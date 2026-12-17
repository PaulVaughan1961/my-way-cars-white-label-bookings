"use client";

import Link from "next/link";
import BookingQuoteEditor, { type QuoteSummary } from "@/app/components/BookingQuoteEditor";
import { isTentative, requestIntentLabel, deadlineText, customerAcceptedQuote, customerQuoteAction } from "@/lib/bookingWorkflow";
import OperatorLogoutButton from "@/app/components/OperatorLogoutButton";
import OperatorPushNotifications from "@/app/components/OperatorPushNotifications";
import PersonalDiaryStrip from "@/app/components/PersonalCommitments";
import PassengerCount from "@/app/components/PassengerCount";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import {
  DEFAULT_BUSINESS_NAME,
  loadBusinessName,
} from "@/lib/businessBranding";

type BookingRow = {
  id: string;
  created_at?: string | null;
  account_name?: string | null;
  passenger_name?: string | null;
  passenger_phone?: string | null;
  pickup_address?: string | null;
  dropoff_address?: string | null;
  pickup_datetime?: string | null;
  distance_miles?: number | string | null;
  fare?: number | string | null;
  payment_status?: string | null;
  status?: string | null;
  notes?: string | null;
  passengers?: number | string | null;
  via?: string | null;
  bags_large?: number | string | null;
  bags_small?: number | string | null;
  local_authority?: string | null;
  business_id?: string | null;
  driver_id?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  vehicle?: string | null;
  booking_type?: string | null;
  return_group_id?: string | null;
  return_flight_number?: string | null;
  driver_assignment_status?: string | null;
  driver_assigned_at?: string | null;
  driver_response_at?: string | null;
  driver_decline_reason?: string | null;
  driver_cancellation_acknowledged_at?: string | null;

  lead_passenger?: string | null;
  customer_name?: string | null;
  name?: string | null;
  phone?: string | null;
  mobile?: string | null;
  pickup?: string | null;
  from_address?: string | null;
  dropoff?: string | null;
  to_address?: string | null;
  quoted_fare?: number | string | null;
  amount?: number | string | null;
  pickup_at?: string | null;
  journey_at?: string | null;
  date_time?: string | null;
  journey_type?: string | null;
  type?: string | null;

  [key: string]: unknown;
};

type DriverOption = {
  id: string;
  business_id: string;
  name: string;
  driver_phone?: string | null;
  default_vehicle?: string | null;
  current_vehicle?: string | null;
  active?: boolean | null;
  dispatch_method: "dashboard" | "subcontractor_sms";
};

type ClashRow = {
  key: string;
  type: string;
  start: number;
  end: number;
  bookingIds: string[];
  count: number;
  sameDriver: boolean;
  unassigned: boolean;
  strong: boolean;
};

function getDriverPhone(row: BookingRow): string {
  return pickString(row, ["driver_phone"]);
}

function cleanDisplayText(value: unknown): string {
  if (typeof value !== "string") return "";

  let text = value.trim();

  if (!text) return "";

  text = text
    .replace(/ÔÇö|ÔÇò|ÔÇ£|ÔÇ¥|â€”|â€“|â€˜|â€™|â€œ|â€�|┬ú|�/g, "")
    .trim();

  if (
    !text ||
    text === "—" ||
    text === "–" ||
    text === "-" ||
    text.toLowerCase() === "null" ||
    text.toLowerCase() === "undefined" ||
    text.toLowerCase() === "n/a" ||
    text.toLowerCase() === "none"
  ) {
    return "";
  }

  return text;
}

function displayOrDash(value: unknown): string {
  const cleaned = cleanDisplayText(value);
  return cleaned || "—";
}

function pickString(row: BookingRow, keys: string[]): string {
  for (const key of keys) {
    const value = cleanDisplayText(row[key]);
    if (value) {
      return value;
    }
  }
  return "";
}

function pickNumber(row: BookingRow, keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

function getWhen(row: BookingRow): string {
  return pickString(row, [
    "pickup_datetime",
    "pickup_at",
    "journey_at",
    "date_time",
    "created_at",
  ]);
}

function getName(row: BookingRow): string {
  return (
    pickString(row, [
      "passenger_name",
      "lead_passenger",
      "customer_name",
      "name",
    ]) || "Unnamed booking"
  );
}

function getPhone(row: BookingRow): string {
  return pickString(row, ["passenger_phone", "phone", "mobile"]);
}

function getPickup(row: BookingRow): string {
  return pickString(row, ["pickup_address", "pickup", "from_address"]);
}

function getDropoff(row: BookingRow): string {
  return pickString(row, ["dropoff_address", "dropoff", "to_address"]);
}

function getFare(row: BookingRow): number | null {
  return pickNumber(row, ["fare", "quoted_fare", "amount"]);
}

function getDriver(row: BookingRow): string {
  return pickString(row, ["driver_name", "driver_allocated", "assigned_driver"]);
}

function getVehicle(row: BookingRow): string {
  return pickString(row, ["vehicle", "car_used", "assigned_vehicle"]);
}

function getBookingType(row: BookingRow): string {
  return pickString(row, ["booking_type", "journey_type"]);
}

function getJourneyType(row: BookingRow): string {
  return pickString(row, ["journey_type", "type", "booking_type"]);
}

function parseLocalDateTimeParts(value: string | null | undefined) {
  if (!value) return null;

  const text = String(value).trim();
  const match = text.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/
  );

  if (!match) return null;

  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? "0"),
  };
}

function localDateTimeToMs(value: string | null | undefined): number {
  const parts = parseLocalDateTimeParts(value);
  if (!parts) return Number.NaN;

  return new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  ).getTime();
}

function getWhenMs(row: BookingRow): number {
  const value = getWhen(row);

  if (!value) return Number.NaN;

  const parsed = new Date(value).getTime();

  return Number.isNaN(parsed) ? Number.NaN : parsed;
}

function awaitingDriverCancellationAcknowledgement(booking: BookingRow, now: number) {
  return booking.status === "Cancelled" &&
    Boolean(booking.driver_id) &&
    booking.driver_assignment_status === "Accepted" &&
    booking.driver_cancellation_acknowledged_at === null &&
    getWhenMs(booking) >= now - 48 * 60 * 60 * 1000;
}

function fmtDateTime(value: string): string {
  if (!value) return "No date set";

  const parts = parseLocalDateTimeParts(value);
  if (!parts) return value;

  const d = new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );

  return d.toLocaleString(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/\s+/g, "")}`;
}

function smsHref(phone: string, message?: string): string {
  const recipient = phone.replace(/[^+\d]/g, "");
  if (!message) return `sms:${recipient}`;
  const separator = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? "&" : "?";
  return `sms:${recipient}${separator}body=${encodeURIComponent(message)}`;
}

function mapHref(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    address
  )}`;
}

function getCountdownLabel(value: string, nowMs: number): string {
  if (!value) return "No date set";

  const targetMs = localDateTimeToMs(value);
  if (Number.isNaN(targetMs)) return "Invalid date";

  const diff = targetMs - nowMs;

  if (diff <= 0) {
    return "Due now";
  }

  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function normalizeBookingType(
  rawType: string
): "Airport" | "Long Distance" | "Local" | "" {
  const value = rawType.trim().toLowerCase();

  if (!value) return "";
  if (value.includes("airport")) return "Airport";
  if (value.includes("long")) return "Long Distance";
  if (value.includes("local")) return "Local";

  return "";
}

function makeClashKey(a: string, b: string): string {
  return [a, b].sort().join("__");
}

function DashboardContent() {
  const [completedFlash, setCompletedFlash] = useState<BookingRow | null>(null);
  const searchParams = useSearchParams();
  const focusBookingId = searchParams.get("focus");
  const [businessDisplayName, setBusinessDisplayName] = useState(
    DEFAULT_BUSINESS_NAME
  );
  const [quoteBookingId, setQuoteBookingId] = useState<string | null>(null);
  const [quoteSummaries, setQuoteSummaries] = useState<QuoteSummary[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [allDrivers, setAllDrivers] = useState<DriverOption[]>([]);
  const [assignmentChoices, setAssignmentChoices] = useState<
    Record<string, string>
  >({});
  const clashSectionRef = useRef<HTMLDivElement | null>(null);
  const linkedSectionRef = useRef<HTMLDivElement | null>(null);
  const offendingBookingsRef = useRef<HTMLDivElement | null>(null);
  const editedBookingRef = useRef<HTMLDivElement | null>(null);
  const bookingFiltersRef = useRef<HTMLDivElement | null>(null);

  function scrollToRefWithOffset(
    ref: React.RefObject<HTMLDivElement | null>,
    offset = 120
  ) {
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;

      const y = el.getBoundingClientRect().top + window.scrollY - offset;

      window.scrollTo({
        top: y,
        behavior: "smooth",
      });
    });
  }

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState("Upcoming");
  const [errorMessage, setErrorMessage] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [cardModes, setCardModes] = useState<
    Record<string, "compact" | "normal" | "full">
  >({});
  const [nowMs, setNowMs] = useState(0);
  const [reviewedClashKeys, setReviewedClashKeys] = useState<string[]>([]);
  const [selectedClashBookingIds, setSelectedClashBookingIds] = useState<
    string[]
  >([]);
  const [selectedReturnGroupId, setSelectedReturnGroupId] = useState<string | null>(null);
const [selectedBookings, setSelectedBookings] = useState<string[]>([]);
const [invoiceByBooking, setInvoiceByBooking] = useState<Record<string, { id: string; number: string; status: string }>>({});
const [invoiceStatusError, setInvoiceStatusError] = useState("");

const [showPassengerNames, setShowPassengerNames] =
  useState(true);

  async function loadReviewedClashes() {
    try {
      const supabase = getSupabase();

      const { data, error } = await supabase
        .from("clash_reviews")
        .select("clash_key");

      if (error) throw error;

      setReviewedClashKeys(
        ((data ?? []) as { clash_key: string }[]).map((row) => row.clash_key)
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load clash reviews";
      setErrorMessage(message);
    }
  }

  async function loadBookings(showLoading = true) {
    try {
      if (showLoading) setLoading(true);
      setErrorMessage("");

      const supabase = getSupabase();

      const { data, error } = await supabase
        .from("bookings")
        .select("*")
        .order("pickup_datetime", { ascending: true });

      if (error) throw error;

      setBookings((data as BookingRow[]) ?? []);
      setInvoiceStatusError("");
      const { data: invoiceDocs, error: invoiceError } = await supabase
        .from("billing_documents")
        .select("id,document_number,status")
        .eq("document_type", "invoice")
        .in("status", ["created", "sent"])
        .limit(5000);
      if (invoiceError || (invoiceDocs?.length ?? 0) >= 1000) {
        setInvoiceByBooking({});
        setInvoiceStatusError(`Invoice status is unavailable or exceeds one page: ${invoiceError?.message || "open Billing for the full record"}. Do not issue invoices until this is resolved.`);
      } else if (invoiceDocs?.length) {
        const { data: invoiceLines, error: linesError } = await supabase
          .from("billing_document_bookings")
          .select("document_id,booking_id")
          .in("document_id", invoiceDocs.map(doc => doc.id));
        if (linesError || (invoiceLines?.length ?? 0) >= 1000) {
          setInvoiceByBooking({});
          setInvoiceStatusError(`Invoice journeys could not be fully loaded: ${linesError?.message || "more than one page"}. Do not issue invoices until this is resolved.`);
        } else {
          const documents = new Map(invoiceDocs.map(doc => [doc.id, doc]));
          setInvoiceByBooking(Object.fromEntries((invoiceLines || []).flatMap(line => {
            const doc = documents.get(line.document_id);
            return doc ? [[line.booking_id, { id: doc.id, number: doc.document_number, status: doc.status }]] : [];
          })));
        }
      } else setInvoiceByBooking({});
      const summaries = await supabase.rpc("get_booking_quote_summaries");
      if (!summaries.error) setQuoteSummaries(summaries.data || []);
      else setErrorMessage("Bookings loaded, but customer quote responses could not be refreshed. Please refresh before handling an accepted quote.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to load bookings";
      setErrorMessage(message);
    } finally {
      if (showLoading) setLoading(false);
    }
  }

  async function loadBusinessDisplayName() {
    const supabase = getSupabase();
    setBusinessDisplayName(await loadBusinessName(supabase));
  }

  async function loadDrivers() {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from("drivers")
      .select(
        "id,business_id,name,driver_phone,default_vehicle,current_vehicle,active,dispatch_method"
      )
      .order("name", { ascending: true });

    if (error) {
      setErrorMessage(`Could not load drivers: ${error.message}`);
      return;
    }

    const loadedDrivers = ((data as DriverOption[]) ?? []).filter((driver) =>
      driver.name?.trim()
    );

    setAllDrivers(loadedDrivers);
    setDrivers(
      loadedDrivers.filter((driver) => driver.active !== false)
    );
  }

  async function onRefresh() {
    try {
      setRefreshing(true);
      await loadBookings();
      await loadReviewedClashes();
      await loadDrivers();
    } finally {
      setRefreshing(false);
    }
  }

useEffect(() => {
  const savedFlash = window.sessionStorage.getItem("myWayCarsCompletedFlash");
  if (savedFlash) {
    try {
      setCompletedFlash(JSON.parse(savedFlash) as BookingRow);
    } catch {
      window.sessionStorage.removeItem("myWayCarsCompletedFlash");
    }
  }

  const saved = localStorage.getItem(
    "showPassengerNames"
  );

  if (saved !== null) {
    setShowPassengerNames(saved === "true");
  }
}, []);

useEffect(() => {
  if (!focusBookingId) return;
  if (loading) return;

  const timer = window.setTimeout(() => {
    scrollToRefWithOffset(editedBookingRef, 0);
  }, 150);

  return () => window.clearTimeout(timer);
}, [focusBookingId, loading, bookings.length]);

  useEffect(() => {
    void loadBusinessDisplayName();
    void loadBookings();
    void loadReviewedClashes();
    void loadDrivers();

    const supabase = getSupabase();

    const channel = supabase
      .channel("bookings-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "bookings",
        },
        () => {
          void loadBookings(false);
          void loadReviewedClashes();
        }
      )
      .subscribe();

    // Supabase Realtime may be unavailable if replication is not enabled for
    // this table. Polling provides a reliable fallback for dispatch responses.
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadBookings(false);
      }
    }, 5000);

    return () => {
      window.clearInterval(pollTimer);
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60000);

    return () => window.clearInterval(timer);
  }, []);

const customerResponses = useMemo(() => {
  const states = new Map(quoteSummaries.map(quote => [quote.bookingId, quote.state]));
  const groups = new Map<string, { booking: BookingRow; action: string | null; declined: boolean }>();
  for (const booking of [...bookings].sort((a, b) => getWhenMs(a) - getWhenMs(b))) {
    const state = states.get(booking.id);
    const action = customerQuoteAction(booking, state);
    const declined = state === "declined" && isTentative(booking.status);
    if (!action && !declined) continue;
    const key = booking.return_group_id || booking.id;
    if (!groups.has(key)) groups.set(key, { booking, action, declined });
  }
  return [...groups.values()];
}, [bookings, quoteSummaries]);

function reviewCustomerResponses(filter: "Customer accepted" | "Customer declined") {
  setStatusFilter(filter); setSearchTerm("");
  setCardModes(current => ({ ...current, ...Object.fromEntries(bookings.map(booking => [booking.id, "full" as const])) }));
  window.setTimeout(() => scrollToRefWithOffset(bookingFiltersRef, 0), 0);
}

const filteredBookings = useMemo(() => {
  const quoteStates = new Map(quoteSummaries.map(quote => [quote.bookingId, quote.state]));
  const now = Date.now();
  const needle = searchTerm.trim().toLowerCase();
  const normalisedNeedle = needle.replace(/[^\dA-Za-z]/g, "");
  const matchingDriverNames = new Set<string>();
  const matchingDriverPhones = new Set<string>();

  if (needle) {
    allDrivers.forEach((driver) => {
      const driverName = driver.name.trim().toLowerCase();
      const driverPhone = (driver.driver_phone ?? "").replace(/\D/g, "");
      const matchesName = driverName.includes(needle);
      const matchesPhone =
        !!normalisedNeedle && driverPhone.includes(normalisedNeedle);

      if (matchesName || matchesPhone) {
        matchingDriverNames.add(driverName);
        if (driverPhone) matchingDriverPhones.add(driverPhone);
      }
    });
  }

  const sorted = [...bookings].sort((a, b) => {
    const aTime = getWhenMs(a);
    const bTime = getWhenMs(b);

    const safeA = Number.isNaN(aTime) ? Number.MAX_SAFE_INTEGER : aTime;
    const safeB = Number.isNaN(bTime) ? Number.MAX_SAFE_INTEGER : bTime;

    const aStatus = (a.status ?? "Scheduled").toString();

    if (
      aStatus === "Completed" ||
      aStatus === "Cancelled" ||
      aStatus === "Rejected"
    ) {
      return safeB - safeA;
    }

    return safeA - safeB;
  });

  let result = sorted;

  if (statusFilter === "Upcoming") {
    result = result.filter((row) => {
      const when = getWhenMs(row);
      const status = (row.status ?? "Scheduled").toString();
      const graceMs = 30 * 60 * 1000;

      if (status === "POB") return true;

      return (
        !Number.isNaN(when) &&
        when >= now - graceMs &&
        status !== "Cancelled" &&
        status !== "Completed" &&
        status !== "Rejected" && (!isTentative(status) || customerAcceptedQuote(quoteStates.get(row.id)))
      );
    });
  } else if (statusFilter === "Enquiries") {
    result = result.filter(row => row.request_intent === "enquiry" && isTentative(row.status) && !customerAcceptedQuote(quoteStates.get(row.id)));
  } else if (statusFilter === "Customer accepted") {
    result = result.filter(row => !!customerQuoteAction(row, quoteStates.get(row.id)));
  } else if (statusFilter === "Customer declined") {
    result = result.filter(row => quoteStates.get(row.id) === "declined" && isTentative(row.status));
  } else if (statusFilter === "Unpaid") {
    result = result.filter((row) => {
      const payment = (row.payment_status ?? "Unpaid").toString();
      const status = (row.status ?? "Scheduled").toString();

      return payment === "Unpaid" && status === "Completed";
    });
  } else if (statusFilter === "Needs Action") {
    result = result.filter((row) => {
      const when = getWhenMs(row);
      const status = (row.status ?? "Scheduled").toString();
      const assignment = (row.driver_assignment_status ?? "").toString();

      if (status === "Cancelled") return awaitingDriverCancellationAcknowledgement(row, now);
      if (isTentative(status)) return true;
      if (assignment === "Declined") return true;
      if (assignment === "Awaiting response") return true;
      if (status === "Scheduled" && !getDriver(row)) return true;

      return (
        !Number.isNaN(when) &&
        when < now &&
        status !== "Completed" &&
        status !== "Rejected" && !isTentative(status)
      );
    });
  } else if (statusFilter !== "All") {
    result = result.filter(
      (row) => (row.status ?? "Scheduled").toString() === statusFilter
    );
  }

  if (!needle) return result;

  return result.filter((row) => {
    const whenText = getWhen(row);
    const whenParts = parseLocalDateTimeParts(whenText);

    const ukDateText = whenParts
      ? new Date(
          whenParts.year,
          whenParts.month - 1,
          whenParts.day
        ).toLocaleDateString("en-GB")
      : "";

    const shortUkDateText = ukDateText.slice(0, 5);

    const haystack = [
      getName(row),
      getPhone(row),
      getPickup(row),
      getDropoff(row),
      getDriver(row),
      getVehicle(row),
      ukDateText,
      shortUkDateText,
      fmtDateTime(getWhen(row)),
      getWhen(row),
      pickString(row, ["notes"]),
      pickString(row, ["via"]),
      pickString(row, ["local_authority"]),
      pickString(row, [
        "account_name",
        "account",
        "customer_account",
        "business_name",
        "company_name",
      ]),
      pickString(row, ["return_flight_number"]),
      (row.status ?? "Scheduled").toString(),
      (row.payment_status ?? "Unpaid").toString(),
    ]
      .join(" ")
      .toLowerCase();

    const normalisedHaystack = haystack.replace(/[^\dA-Za-z]/g, "");
    const bookingDriverName = getDriver(row).trim().toLowerCase();
    const bookingDriverPhone = getDriverPhone(row).replace(/\D/g, "");
    const matchesDriverRecord =
      matchingDriverNames.has(bookingDriverName) ||
      (!!bookingDriverPhone && matchingDriverPhones.has(bookingDriverPhone));

    return (
      haystack.includes(needle) ||
      normalisedHaystack.includes(normalisedNeedle) ||
      matchesDriverRecord
    );
  });
}, [allDrivers, bookings, quoteSummaries, statusFilter, searchTerm]);

const matchedDriverSearch = useMemo(() => {
  const needle = searchTerm.trim().toLowerCase();
  if (!needle) return null;

  const normalisedNeedle = needle.replace(/\D/g, "");

  return (
    allDrivers.find((driver) => {
      const driverName = driver.name.trim().toLowerCase();
      const driverPhone = (driver.driver_phone ?? "").replace(/\D/g, "");

      return (
        driverName.includes(needle) ||
        (!!normalisedNeedle && driverPhone.includes(normalisedNeedle))
      );
    }) ?? null
  );
}, [allDrivers, searchTerm]);

const unpaidTotal = useMemo(() => {
  return bookings.reduce((sum, row) => {
      const payment = (row.payment_status ?? "Unpaid").toString();
      const status = (row.status ?? "Scheduled").toString();

      if (payment === "Unpaid" && status === "Completed") {
        const fare = getFare(row);
        return sum + (fare ?? 0);
      }

      return sum;
    }, 0);
  }, [bookings]);

  const todayStats = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    let jobs = 0;
    let revenue = 0;
    let unpaid = 0;

    bookings.forEach((row) => {
      const whenMs = getWhenMs(row);
      const status = (row.status ?? "Scheduled").toString();
      const payment = (row.payment_status ?? "Unpaid").toString();
      const fare = getFare(row) ?? 0;

      if (
        !Number.isNaN(whenMs) &&
        whenMs >= today.getTime() &&
        whenMs < tomorrow.getTime() &&
        status !== "Cancelled" && status !== "Rejected" && !isTentative(status)
      ) {
        jobs += 1;

        if (status === "Completed") {
          revenue += fare;

          if (payment === "Unpaid") {
            unpaid += fare;
          }
        }
      }
    });

    return { jobs, revenue, unpaid };
  }, [bookings]);

  const dashboardStats = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    let jobs = 0;
    let revenue = 0;
    let unpaid = 0;

    bookings.forEach((row) => {
      const whenMs = getWhenMs(row);
      const status = (row.status ?? "Scheduled").toString();
      const payment = (row.payment_status ?? "Unpaid").toString();
      const fare = getFare(row) ?? 0;

      if (
        !Number.isNaN(whenMs) &&
        whenMs >= today.getTime() &&
        whenMs < tomorrow.getTime() &&
        status !== "Cancelled" && status !== "Rejected" && !isTentative(status)
      ) {
        jobs += 1;

        if (status === "Completed") {
          revenue += fare;

          if (payment === "Unpaid") {
            unpaid += fare;
          }
        }
      }
    });

    return { jobs, revenue, unpaid };
  }, [bookings]);

  const detectedClashes = useMemo(() => {
    const relevant = bookings
      .map((row) => {
        const whenMs = getWhenMs(row);
        const type = normalizeBookingType(getBookingType(row));
        const driver = getDriver(row);
        const status = (row.status ?? "Scheduled").toString();

        return {
          id: row.id,
          whenMs,
          type,
          driver,
          status,
        };
      })
      .filter(
        (row) =>
          !Number.isNaN(row.whenMs) &&
          row.status !== "Cancelled" &&
          row.status !== "Completed" && row.status !== "Rejected" && row.status !== "Pending Approval"
      )
      .sort((a, b) => a.whenMs - b.whenMs);

    const clashes: ClashRow[] = [];
    const seen = new Set<string>();

    function getWindowMinutes(
      aType: "Airport" | "Long Distance" | "Local" | "",
      bType: "Airport" | "Long Distance" | "Local" | ""
    ) {
      const longWindowTypes = new Set(["Airport", "Long Distance"]);

      if (longWindowTypes.has(aType) || longWindowTypes.has(bType)) {
        return 120;
      }

      return 30;
    }

    for (let i = 0; i < relevant.length; i++) {
      for (let j = i + 1; j < relevant.length; j++) {
        const first = relevant[i];
        const second = relevant[j];

        const diffMinutes = Math.abs(second.whenMs - first.whenMs) / 60000;
        const windowMinutes = getWindowMinutes(first.type, second.type);

        if (diffMinutes > windowMinutes) {
          continue;
        }

        const bookingIds = [first.id, second.id].sort();
        const key = makeClashKey(bookingIds[0], bookingIds[1]);

        if (seen.has(key)) continue;
        seen.add(key);

        const firstDriver = first.driver.trim();
        const secondDriver = second.driver.trim();

        const sameDriver =
          !!firstDriver &&
          !!secondDriver &&
          firstDriver.toLowerCase() === secondDriver.toLowerCase();

        const unassigned = !firstDriver || !secondDriver;

        if (reviewedClashKeys.includes(key)) continue;

        const clashType =
          first.type === second.type
            ? first.type || "General"
            : `${first.type || "General"} / ${second.type || "General"}`;

        clashes.push({
          key,
          type: clashType,
          start: first.whenMs,
          end: second.whenMs,
          bookingIds,
          count: 2,
          sameDriver,
          unassigned,
          strong: sameDriver || unassigned,
        });
      }
    }

    return clashes;
  }, [bookings, reviewedClashKeys]);

  const linkedBookings = useMemo(() => {
    if (!selectedReturnGroupId) return [];

    return bookings
      .filter((b) => b.return_group_id === selectedReturnGroupId)
      .sort((a, b) => getWhenMs(a) - getWhenMs(b));
  }, [bookings, selectedReturnGroupId]);

  function openLinkedBookings(returnGroupId: string) {
    setSelectedReturnGroupId(returnGroupId);
    window.setTimeout(() => scrollToRefWithOffset(linkedSectionRef, 24), 0);
  }

  const clashSummaryText = useMemo(() => {
    if (detectedClashes.length === 0) return "";

    return detectedClashes
      .map((c) => {
        const label = c.strong ? "clash" : "cluster";
        let reason = "";

        if (c.sameDriver && c.unassigned) {
          reason = "same driver + unassigned";
        } else if (c.sameDriver) {
          reason = "same driver";
        } else if (c.unassigned) {
          reason = "unassigned driver";
        } else {
          reason = "jobs close together";
        }

        return `${c.type} ${label}${
          c.count > 2 ? ` (${c.count} jobs)` : ""
        } — ${reason}`;
      })
      .join(" • ");
  }, [detectedClashes]);

  const selectedRows = useMemo(
  () => bookings.filter((b) => selectedBookings.includes(b.id)),
  [bookings, selectedBookings]
);
const selectedInvoiced = selectedBookings.map(id => invoiceByBooking[id]).filter(Boolean);

const selectedTotal = useMemo(
  () =>
    selectedRows.reduce(
      (sum, row) => sum + (getFare(row) ?? 0),
      0
    ),
  [selectedRows]
);

  const nextJob = useMemo(() => {
    const now = Date.now();

    const pobJob =
      [...bookings]
        .filter((row) => (row.status ?? "Scheduled").toString() === "POB")
        .sort((a, b) => getWhenMs(a) - getWhenMs(b))[0] ?? null;

    if (pobJob) return pobJob;

  return (
  [...bookings]
    .filter((row) => {
      const when = getWhenMs(row);
      const status = (row.status ?? "Scheduled").toString();

      return (
        !Number.isNaN(when) &&
        status !== "Cancelled" &&
        status !== "Completed" &&
status !== "POB" &&
status !== "Rejected" && !isTentative(status)
      );
    })
    .sort((a, b) => getWhenMs(a) - getWhenMs(b))[0] ?? null
);
  }, [bookings]);

  const dispatchAttentionCount = useMemo(
    () =>
      bookings.filter((booking) => {
        const status = (booking.status ?? "Scheduled").toString();
        const assignment = (
          booking.driver_assignment_status ?? ""
        ).toString();
        if (status === "Cancelled") return awaitingDriverCancellationAcknowledgement(booking, nowMs);
        if (
          status === "Completed" ||
          status === "Rejected"
        ) {
          return false;
        }
        return (
          isTentative(status) ||
          assignment === "Declined" ||
          assignment === "Awaiting response" ||
          (status === "Scheduled" && !getDriver(booking))
        );
      }).length,
    [bookings, nowMs]
  );

async function updateBooking(
  id: string,
  patch: Partial<BookingRow>
) {
  if (patch.status === "Completed") {
    const booking = bookings.find((row) => row.id === id);
    const pickupMs = booking?.pickup_datetime
      ? new Date(booking.pickup_datetime).getTime()
      : Number.NaN;

    if (pickupMs > Date.now()) {
      const confirmed = window.confirm(
        `WARNING: This journey has not happened yet.\n\nScheduled pickup: ${new Date(pickupMs).toLocaleString()}\n\nYou are about to mark this booking Completed and ${patch.payment_status === "Paid" ? "Paid" : "Unpaid"} before its scheduled pickup. It will disappear from Upcoming jobs.\n\nAre you sure you want to complete it early? Select OK to confirm, or Cancel to keep the booking unchanged.`
      );
      if (!confirmed) return;
    }
  }

  try {
    setBusyId(id);
    setErrorMessage("");

    const supabase = getSupabase();

    const { error } = await supabase
      .from("bookings")
  .update(patch as never)
      .eq("id", id);

    if (error) throw error;

    setBookings((current) =>
      current.map((row) =>
        row.id === id ? { ...row, ...patch } : row
      )
    );

if (patch.status === "Completed") {
  const completedBooking =
    bookings.find((b) => b.id === id) ?? null;

  setCompletedFlash(completedBooking);
  if (completedBooking) {
    window.sessionStorage.setItem(
      "myWayCarsCompletedFlash",
      JSON.stringify(completedBooking)
    );
  }
}

  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to update booking";

    setErrorMessage(message);
  } finally {
    setBusyId(null);
  }
}

async function assignBookingToDriver(
  booking: BookingRow,
  driverId: string
) {
  const selectedDriver = drivers.find(
    (driver) => driver.id === driverId && driver.business_id === booking.business_id
  );
  if (!selectedDriver) {
    window.alert("Select a driver first.");
    return;
  }
  if (booking.driver_id === selectedDriver.id) {
    window.alert("This driver is already assigned to the booking.");
    return;
  }

  const vehicle =
    selectedDriver.current_vehicle?.trim() ||
    selectedDriver.default_vehicle?.trim() ||
    "";
  const isSubcontractor = selectedDriver.dispatch_method === "subcontractor_sms";
  const confirmed = window.confirm(
    isSubcontractor
      ? `Has ${selectedDriver.name} accepted this job? This will assign the booking to them.`
      : `Assign this booking to ${selectedDriver.name}${
          vehicle ? ` in ${vehicle}` : ""
        }? The driver will need to accept it.`
  );
  if (!confirmed) return;

  try {
    setBusyId(booking.id);
    setErrorMessage("");
    const assignedAt = new Date().toISOString();
    const patch: Partial<BookingRow> = {
      driver_id: selectedDriver.id,
      driver_name: selectedDriver.name,
      driver_phone: selectedDriver.driver_phone?.trim() || null,
      vehicle: vehicle || null,
      driver_assignment_status: isSubcontractor ? "Accepted" : "Awaiting response",
      driver_assigned_at: assignedAt,
      driver_response_at: isSubcontractor ? assignedAt : null,
      driver_decline_reason: null,
    };
    const supabase = getSupabase();
    const update = supabase
      .from("bookings")
      .update(patch as never)
      .eq("id", booking.id);
    if (isSubcontractor) {
      update.eq("status", "Scheduled");
      if (booking.driver_assigned_at) {
        update.eq("driver_assigned_at", booking.driver_assigned_at);
      } else {
        update.is("driver_assigned_at", null);
      }
    }
    const { data, error } = await update.select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("The booking changed. Refresh the dashboard and try again.");

    setBookings((current) =>
      current.map((row) =>
        row.id === booking.id ? { ...row, ...patch } : row
      )
    );
    window.alert(
      isSubcontractor
        ? `Acceptance recorded for ${selectedDriver.name}. You can now text the job details.`
        : `Booking assigned to ${selectedDriver.name}. Awaiting driver response.`
    );
  } catch (error) {
    setErrorMessage(
      error instanceof Error ? error.message : "Could not assign the driver"
    );
  } finally {
    setBusyId(null);
  }
}

async function workflowAction(booking: BookingRow, action: "hold" | "withdraw" | "approve") {
  if (!window.confirm(action === "hold" ? "Mark this journey TBC? It will stay tentative until confirmed." : action === "approve" ? "Confirm all journeys in this accepted quote? Check availability first. Please notify the customer after confirming." : "Withdraw the current confirmation link?")) return;
  try {
    setBusyId(booking.id); setErrorMessage("");
    const { data: { session } } = await getSupabase().auth.getSession();
    if (!session) throw new Error("Please sign in again.");
    const response = await fetch("/api/booking-requests/workflow", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
      body: JSON.stringify({ action, bookingId: booking.id }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to update booking.");
    await loadBookings(false);
    if (action === "approve") {
      setStatusFilter("Upcoming"); setSearchTerm("");
      setCardModes(current => ({ ...current, ...Object.fromEntries(bookings.filter(row => row.id === booking.id || (!!booking.return_group_id && row.return_group_id === booking.return_group_id)).map(row => [row.id, "full" as const])) }));
      window.setTimeout(() => scrollToRefWithOffset(bookingFiltersRef, 0), 0);
      window.alert("Booking confirmed. Assign a driver next and notify the customer. Their quote link now also shows confirmation.");
    }
  } catch (e) { setErrorMessage(e instanceof Error ? e.message : "Unable to update booking."); }
  finally { setBusyId(null); }
}

async function acceptBookingRequest(booking: BookingRow) {
  if (booking.status === "TBC" && !window.confirm("Confirm this journey now? This makes it a live booking. Any outstanding quote link for this journey will no longer accept a second confirmation.")) return;
  try {
    setBusyId(booking.id);
    setErrorMessage("");
    const supabase = getSupabase();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      throw new Error("Your operator session has expired. Please sign in again.");
    }
    const response = await fetch("/api/booking-requests/accept", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    const result = (await response.json()) as { error?: string; message?: string; notification?: string };
    if (!response.ok) {
      throw new Error(result.error || "Unable to accept booking request");
    }
    await loadBookings();
    const customerPhone =
      booking.passenger_phone ??
      booking.phone ??
      booking.mobile ??
      null;

    if (result.notification && result.notification !== "manual") {
      window.alert(result.message || "Booking confirmed and customer notified.");
    } else if (customerPhone) {
      const pickup =
        booking.pickup_address ??
        booking.pickup ??
        booking.from_address ??
        "Pickup not supplied";
      const dropoff =
        booking.dropoff_address ??
        booking.dropoff ??
        booking.to_address ??
        "Destination not supplied";
      const when =
        booking.pickup_datetime ??
        booking.pickup_at ??
        booking.journey_at ??
        booking.date_time ??
        null;
      const whenText = when ? fmtDateTime(when) : "Date/time not supplied";

      const acceptanceMessage = `${businessDisplayName.toUpperCase()}

Your booking is confirmed.

When:
${whenText}

From:
${pickup}

To:
${dropoff}

We will send your driver details separately.

${businessDisplayName}`;

      window.location.href = `sms:${String(customerPhone).replace(/\s+/g, "")}?body=${encodeURIComponent(acceptanceMessage)}`;
    } else {
      window.alert(
        "Booking request accepted. No customer phone number is available, so please contact the customer manually."
      );
    }
  } catch (error) {
    setErrorMessage(
      error instanceof Error ? error.message : "Unable to accept booking request"
    );
  } finally {
    setBusyId(null);
  }
}

async function rejectBookingRequest(booking: BookingRow) {
  if (quoteSummaries.some(quote => quote.bookingId === booking.id && quote.state === "declined")) {
    setErrorMessage("This quote has already been declined by the customer.");
    return;
  }
  const defaultReason =
    "Unfortunately, we do not have availability for the requested journey.";
  const enteredReason = window.prompt(
    "Reason shown to the customer:",
    defaultReason
  );

  if (enteredReason === null) return;

  const reason = enteredReason.trim();
  if (!reason) {
    window.alert("Please enter a reason for rejecting the request.");
    return;
  }

  const confirmed = window.confirm(
    booking.return_group_id
      ? "Reject only this journey leg and notify the customer? The linked journey will keep its current status."
      : "Reject this booking request and notify the customer?"
  );

  if (!confirmed) return;

  try {
    setBusyId(booking.id);
    setErrorMessage("");

    const supabase = getSupabase();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session) {
      throw new Error("Your operator session has expired. Please sign in again.");
    }

    const response = await fetch("/api/booking-requests/reject", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ bookingId: booking.id, reason }),
    });

    const result = (await response.json()) as {
      error?: string;
      message?: string;
    };

    if (!response.ok) {
      throw new Error(result.error || "Unable to reject booking request");
    }

    await loadBookings();

    const customerPhone =
      booking.passenger_phone ??
      booking.phone ??
      booking.mobile ??
      null;

    if (customerPhone) {
      const pickup =
        booking.pickup_address ??
        booking.pickup ??
        booking.from_address ??
        "Pickup not supplied";
      const dropoff =
        booking.dropoff_address ??
        booking.dropoff ??
        booking.to_address ??
        "Destination not supplied";
      const when =
        booking.pickup_datetime ??
        booking.pickup_at ??
        booking.journey_at ??
        booking.date_time ??
        null;
      const whenText = when ? fmtDateTime(when) : "Date/time not supplied";

      const rejectionMessage = `${businessDisplayName.toUpperCase()}

    Unfortunately, we are unable to accept your booking request.

    When:
    ${whenText}

    From:
    ${pickup}

    To:
    ${dropoff}

    Reason:
    ${reason}

    We apologise that we cannot help on this occasion.

    ${businessDisplayName}`;

      window.location.href = `sms:${String(customerPhone).replace(/\s+/g, "")}?body=${encodeURIComponent(rejectionMessage)}`;
    } else {
      window.alert(
        `${result.message || "Booking request rejected."} No customer phone number is available, so please contact the customer manually.`
      );
    }
  } catch (error) {
    setErrorMessage(
      error instanceof Error ? error.message : "Unable to reject booking request"
    );
  } finally {
    setBusyId(null);
  }
}

async function markClashResolved(
  clashKey: string,
  bookingIds: string[]
) {
  try {
    setErrorMessage("");

    const supabase = getSupabase();
    const sortedIds = [...bookingIds].sort();

 const { error } = await supabase
  .from("clash_reviews")
  .upsert({
    clash_key: clashKey,
    booking_a_id: sortedIds[0],
    booking_b_id: sortedIds[1],
  } as never);

if (error) throw error;

      setReviewedClashKeys((current) =>
        current.includes(clashKey) ? current : [...current, clashKey]
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to resolve clash";
      setErrorMessage(message);
    }
  }

  async function onMarkPaid(id: string) {
    await updateBooking(id, { payment_status: "Paid" });
  }

  async function onCancel(id: string) {
    const ok = window.confirm("Cancel this booking?");
    if (!ok) return;
    await updateBooking(id, { status: "Cancelled" });
  }
function toggleBookingSelection(id: string) {
  setSelectedBookings((current) =>
    current.includes(id)
      ? current.filter((x) => x !== id)
      : [...current, id]
  );
}

  function cycleCardMode(id: string) {
    setCardModes((current) => {
      const currentMode = current[id] ?? "compact";

      const nextMode =
        currentMode === "compact"
          ? "normal"
          : currentMode === "normal"
          ? "full"
          : "compact";

      return {
        ...current,
        [id]: nextMode,
      };
    });
  }

  function stopCardToggle(e: React.MouseEvent) {
    e.stopPropagation();
  }


  function BookingCard({
  
    
    booking,
    
    forceExpanded = false,
    highlightClash = false,
  }: {
    booking: BookingRow;
    forceExpanded?: boolean;
    highlightClash?: boolean;
  }) {
    const driver = cleanDisplayText(getDriver(booking));
    const vehicle = cleanDisplayText(getVehicle(booking));
    const bookingType = cleanDisplayText(getBookingType(booking));
    const journeyType = cleanDisplayText(getJourneyType(booking));
    const when = getWhen(booking);
    const name = getName(booking);
    const phone = getPhone(booking);
    const pickup = getPickup(booking);
    const dropoff = getDropoff(booking);
    const fare = getFare(booking);
    const status = (booking.status ?? "Scheduled").toString();
    const tentative = isTentative(status);
    const quoteSummary = quoteSummaries.find(q => q.bookingId === booking.id);
    const intentLabel = customerAcceptedQuote(quoteSummary?.state) ? "CUSTOMER ACCEPTED" : quoteSummary?.state === "declined" ? "CUSTOMER DECLINED" : requestIntentLabel(booking.request_intent);
    const customerAction = customerQuoteAction(booking, quoteSummary?.state);
    const paymentStatus = (booking.payment_status ?? "Unpaid").toString();
    const driverAssignmentStatus = (
      booking.driver_assignment_status ?? ""
    ).toString();
    const cancellationAcknowledgedAt = booking.driver_cancellation_acknowledged_at;
    const showCancellationAcknowledgement = status === "Cancelled" &&
      Boolean(booking.driver_id) && driverAssignmentStatus === "Accepted" &&
      cancellationAcknowledgedAt !== undefined;
    const bookingDrivers = drivers.filter((option) => option.business_id === booking.business_id);
    const selectedDriverId =
      assignmentChoices[booking.id] ??
      booking.driver_id ??
      bookingDrivers.find((option) => option.name === driver)?.id ??
      "";
    const selectedDriver = bookingDrivers.find((option) => option.id === selectedDriverId);
    const sameAssignedDriver = Boolean(booking.driver_id && booking.driver_id === selectedDriverId);
    const selectedSubcontractor = selectedDriver?.dispatch_method === "subcontractor_sms"
      ? selectedDriver
      : null;
    const assignedDriver = allDrivers.find((option) =>
      option.business_id === booking.business_id &&
      (booking.driver_id ? option.id === booking.driver_id : option.name === driver)
    );
    const assignedSubcontractor = assignedDriver?.dispatch_method === "subcontractor_sms"
      ? assignedDriver
      : null;
    const notes = cleanDisplayText(booking.notes);
    const via = cleanDisplayText(booking.via);
    const localAuthority = cleanDisplayText(booking.local_authority);
    const passengers = pickNumber(booking, ["passengers"]);
    const bagsLarge = pickNumber(booking, ["bags_large"]);
    const bagsSmall = pickNumber(booking, ["bags_small"]);
    const distanceMiles = pickNumber(booking, ["distance_miles"]);
    const isBusy = busyId === booking.id;
    const isSelected = selectedBookings.includes(booking.id);
    const existingInvoice = invoiceByBooking[booking.id];
    const cardMode = forceExpanded ? "full" : cardModes[booking.id] ?? "compact";
    const compact = cardMode === "compact";
    const expanded = cardMode === "full";
    const countdown = getCountdownLabel(when, nowMs);
    const driverPhone = getDriverPhone(booking);
    const subcontractorPhone = assignedSubcontractor?.driver_phone?.trim() || "";
    const acceptedSubcontractor = !!assignedSubcontractor && driverAssignmentStatus === "Accepted";
    const subcontractorPickupTime = pickString(booking, [
      "pickup_datetime", "pickup_at", "journey_at", "date_time",
    ]);
    const pickupHasOffset = /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(subcontractorPickupTime);
    const subcontractorPickupLabel = pickupHasOffset && Number.isFinite(Date.parse(subcontractorPickupTime))
      ? new Intl.DateTimeFormat("en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Europe/London",
        }).format(new Date(subcontractorPickupTime))
      : fmtDateTime(subcontractorPickupTime);
    const jobSummary = [
      `PICKUP TIME\n${subcontractorPickupTime ? subcontractorPickupLabel + " UK time" : "To be confirmed"}`,
      `PASSENGER\n${name}\nPhone: ${phone || "Not supplied"}`,
      `FROM\n${displayOrDash(pickup)}`,
      via ? `VIA\n${via}` : "",
      `TO\n${displayOrDash(dropoff)}`,
      booking.return_flight_number && /(?:airport|heathrow|gatwick|stansted|luton|\b(?:LHR|LGW|STN|LTN|LCY|BHX|BRS|SOU)\b)/i.test(booking.pickup_address ?? "") ? `FLIGHT\n${booking.return_flight_number}` : "",
      passengers === null ? "" : `PASSENGERS\n${passengers}`,
      bagsLarge === null && bagsSmall === null
        ? ""
        : `LUGGAGE\n${bagsLarge ?? "unspecified"} large bags, ${bagsSmall ?? "unspecified"} small bags`,
      notes ? `BOOKING NOTES\n${notes}` : "",
    ].filter(Boolean);

    const linkedPair = booking.return_group_id
      ? bookings
          .filter((b) => b.return_group_id === booking.return_group_id)
          .sort((a, b) => getWhenMs(a) - getWhenMs(b))
      : [];

    const isOutboundLeg =
      linkedPair.length > 1 ? linkedPair[0]?.id === booking.id : false;

    return (
      <div
        onClick={() => {
          if (!forceExpanded) {
            cycleCardMode(booking.id);
          }
        }}
        className={`relative cursor-pointer rounded-2xl border p-4 transition hover:shadow-md ${
          highlightClash
            ? "border-rose-500 bg-rose-50 shadow-md ring-2 ring-rose-300"
            : isTentative(status)
            ? "border-amber-500 bg-amber-50 shadow-lg ring-4 ring-amber-200"
            : driverAssignmentStatus === "Declined"
            ? "border-red-500 bg-red-50 shadow-lg ring-4 ring-red-200"
            : driverAssignmentStatus === "Awaiting response"
            ? "border-amber-400 bg-amber-50 shadow-md ring-2 ring-amber-200"
            : status === "POB"
            ? "border-amber-300 bg-amber-50 shadow-md"
            : (() => {
                const whenMs = getWhenMs(booking);
                const diff = whenMs - nowMs;

                if (diff <= 15 * 60 * 1000) {
                  return "border-red-300 bg-red-50 shadow-sm";
                }

                if (diff <= 60 * 60 * 1000) {
                  return "border-blue-300 bg-blue-50 shadow-sm";
                }

                return "bg-white shadow-sm";
              })()
        }`}
      >
        {existingInvoice && <Link
          href={`/receipt-multi?document_id=${existingInvoice.id}&type=invoice`}
          onClick={event => event.stopPropagation()}
          className="mb-3 inline-block rounded bg-indigo-100 px-3 py-1 text-sm font-bold text-indigo-900 underline"
        >{existingInvoice.status === "sent" ? "INVOICED" : "INVOICE CREATED"}: {existingInvoice.number}</Link>}
        {showCancellationAcknowledgement && (
          <p className={`mb-3 rounded-xl px-3 py-2 text-sm font-semibold ${cancellationAcknowledgedAt
            ? "bg-green-50 text-green-800"
            : "bg-amber-50 text-amber-900"}`}>
            {cancellationAcknowledgedAt
              ? `Cancellation acknowledged by ${driver || "the driver"} at ${new Date(cancellationAcknowledgedAt).toLocaleString("en-GB", {
                  dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London",
                })} UK time`
              : awaitingDriverCancellationAcknowledgement(booking, nowMs)
                ? `Cancelled · Awaiting acknowledgement from ${driver || "the driver"}`
                : "Cancelled · No driver acknowledgement recorded"}
          </p>
        )}
        {customerAction && <div className="mb-3 rounded-xl border-2 border-blue-600 bg-blue-50 p-3 text-sm text-blue-950">
          <p className="font-semibold">{name}</p>
          <p className="font-black">{quoteSummary?.state === "awaiting_operator" ? "CUSTOMER ACCEPTED — BOOKING REQUEST NEEDS ACTION" : "NEW CUSTOMER BOOKING — ACTION REQUIRED"}</p>
          <p>{quoteSummary?.state === "awaiting_operator" ? "Customer accepted the quote. Awaiting your confirmation; this journey is not confirmed yet." : "Customer confirmed the booking."}</p>
          <p className="font-bold">Next: {customerAction}.</p>
          {compact && <button type="button" onClick={event => { event.stopPropagation(); setCardModes(current => ({ ...current, [booking.id]: "full" })); }} className="mt-2 rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white">Review booking</button>}
        </div>}
        {quoteSummary?.state === "declined" && tentative && <p className="mb-3 rounded-xl border border-slate-300 bg-slate-100 p-3 text-sm font-bold">CUSTOMER DECLINED QUOTE — no booking confirmed. Review the enquiry or issue a revised quote.</p>}
  {compact ? (
  <div className="flex items-start justify-between gap-3 text-sm text-slate-900">

    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="max-w-full font-semibold [overflow-wrap:anywhere]">{name}</span>
        <PassengerCount value={booking.passengers} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
      {isTentative(status) ? (
        <span className="shrink-0 rounded-full bg-amber-500 px-2 py-1 text-xs font-black text-slate-950">
          {status === "TBC" ? "TBC · " : ""}{intentLabel}
        </span>
      ) : null}
      {status === "Cancelled" ? (
        <span className="shrink-0 rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-800">
          CANCELLED
        </span>
      ) : driverAssignmentStatus === "Declined" ? (
        <span className="shrink-0 rounded-full bg-red-600 px-2 py-1 text-xs font-black text-white">
          DRIVER DECLINED
        </span>
      ) : driverAssignmentStatus === "Awaiting response" ? (
        <span className="shrink-0 rounded-full bg-amber-200 px-2 py-1 text-xs font-bold text-amber-900">
          AWAITING DRIVER
        </span>
      ) : driverAssignmentStatus === "Accepted" ? (
        <span className="shrink-0 rounded-full bg-green-100 px-2 py-1 text-xs font-bold text-green-800">
          DRIVER ACCEPTED
        </span>
      ) : null}
      {booking.return_group_id ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            openLinkedBookings(booking.return_group_id!);
          }}
          className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-200"
          title="Open both linked journeys"
        >
          Linked
        </button>
      ) : null}

      </div>
      <div className="mt-1 text-xs text-slate-600 [overflow-wrap:anywhere]">
        {(() => {
          const parts = parseLocalDateTimeParts(when);

          if (!parts) {
            return `— | — | ${displayOrDash(pickup)}`;
          }

          const d = new Date(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            parts.minute,
            parts.second
          );

          const dateText = d.toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "2-digit",
            year: "2-digit",
          });

          const timeText = d.toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          });

          return `${dateText} | ${timeText} | ${displayOrDash(
            pickup
          )}`;
        })()}
      </div>
    </div>

    <button
      disabled={tentative}
      onClick={(e) => {
        e.stopPropagation();
        toggleBookingSelection(booking.id);
      }}
      className={`shrink-0 rounded-lg px-3 py-1 text-xs font-medium ${
        isSelected
          ? "bg-green-600 text-white"
          : "bg-slate-200 text-slate-900"
      }`}
    >
      {isSelected ? "Added" : "Invoice"}
    </button>

  </div>
) : (
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              {isTentative(status) ? (
                <div className="mb-3 rounded-xl bg-amber-500 px-4 py-2 text-center text-sm font-black tracking-wide text-slate-950 shadow">
                  {status === "TBC" ? "TBC — " : ""}{intentLabel} — ACTION REQUIRED
                </div>
              ) : null}
              {highlightClash ? (
                <div className="mb-2">
                  <span className="rounded-full bg-rose-600 px-2 py-1 text-xs font-bold text-white">
                    CLASH
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="max-w-full text-lg font-semibold [overflow-wrap:anywhere]">{name}</div>
                <PassengerCount value={booking.passengers} />
              </div>

              {booking.account_name && (
                <div className="mt-1 inline-block rounded-full bg-purple-100 px-2 py-1 text-xs font-semibold text-purple-700">
                  {booking.account_name}
                </div>
              )}

{booking.return_group_id ? (
  <button
    type="button"
    onClick={(event) => {
      event.stopPropagation();
      openLinkedBookings(booking.return_group_id!);
    }}
    className="mt-1 inline-block rounded-full bg-indigo-100 px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-200"
    title="Open both linked journeys"
  >
    Linked return booking
  </button>
) : null}

{booking.return_flight_number && /(?:airport|heathrow|gatwick|stansted|luton|\b(?:LHR|LGW|STN|LTN|LCY|BHX|BRS|SOU)\b)/i.test(booking.pickup_address ?? "") ? (
  <div className="mt-1 inline-block rounded-full bg-sky-100 px-2 py-1 text-xs font-semibold text-sky-700">
    Flight: {booking.return_flight_number}
  </div>
) : null}

<div className="text-sm text-slate-600">{fmtDateTime(when)}</div>


              <div
                className={`mt-1 text-xs font-medium ${
                  countdown.includes("d")
                    ? "text-slate-500"
                    : countdown.includes("h")
                    ? "text-amber-600"
                    : countdown.includes("m")
                    ? "text-red-600"
                    : "text-red-700 font-bold"
                }`}
              >
                Countdown: {countdown}
              </div>
            </div>

            <div className="shrink-0 text-right text-sm">
              <div className="font-medium">{status}</div>
              <div className="text-slate-500">{paymentStatus}</div>
              <div className="mt-1 text-xs text-slate-400">
                {expanded ? "Tap to collapse" : "Tap to expand"}
              </div>
            </div>
          </div>
        )}

        {!compact && (
          <>
            <div className="space-y-1 text-sm text-slate-700">
              <div>
                <span className="font-medium">From:</span> {displayOrDash(pickup)}
              </div>
              <div>
                <span className="font-medium">To:</span> {displayOrDash(dropoff)}
              </div>
              <div>
                <span className="font-medium">Phone:</span> {displayOrDash(phone)}
              </div>
              <div>
                <span className="font-medium">Fare:</span>{" "}
                {fare === null ? "—" : `£${fare.toFixed(2)}`}
              </div>
              <div>
                <span className="font-medium">Driver:</span>{" "}
                <span className="font-semibold text-blue-700">
                  {driver || "Unassigned"}
                </span>
              </div>
              <div>
                <span className="font-medium">Vehicle:</span>{" "}
                {vehicle || "Unassigned"}
              </div>
              <div>
                <span className="font-medium">Type:</span> {displayOrDash(bookingType)}
              </div>

              {status !== "Cancelled" && (() => {
                const hasDriver = !!driver;
                const whenMs = getWhenMs(booking);
                const diff = whenMs - nowMs;

                if (driverAssignmentStatus === "Declined") {
                  return (
                    <div className="mt-2 rounded-xl border-2 border-red-500 bg-red-50 p-3 text-sm font-bold text-red-800">
                      DRIVER DECLINED — {driver || "assigned driver"}
                      {booking.driver_decline_reason ? (
                        <div className="mt-1 font-medium">
                          Reason: {booking.driver_decline_reason}
                        </div>
                      ) : null}
                      <div className="mt-1">Reassign this booking now.</div>
                    </div>
                  );
                }

                if (driverAssignmentStatus === "Awaiting response") {
                  return (
                    <div className="mt-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-sm font-bold text-amber-800">
                      Awaiting response from {driver || "driver"}
                    </div>
                  );
                }

                if (
                  driverAssignmentStatus === "Accepted" ||
                  (hasDriver && !driverAssignmentStatus)
                ) {
                  return (
                    <div className="mt-2 rounded-xl border border-green-300 bg-green-50 p-2 text-sm font-semibold text-green-700">
                      Driver accepted
                    </div>
                  );
                }

                if (!Number.isNaN(whenMs) && diff <= 2 * 60 * 60 * 1000) {
                  return (
                    <div className="mt-2 rounded-xl border border-red-300 bg-red-50 p-2 text-sm font-semibold text-red-700 animate-pulse">
                      URGENT — driver not assigned
                    </div>
                  );
                }

                return (
                  <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-2 text-sm font-semibold text-amber-700">
                    Driver not yet assigned
                  </div>
                );
              })()}

              {tentative && <div className="mt-3 space-y-3 rounded-xl border border-purple-300 bg-purple-50 p-3" onClick={e => e.stopPropagation()}>
                <p className="font-bold">{quoteSummary?.state === "declined" ? "CUSTOMER DECLINED — no booking confirmed" : `${intentLabel} · ${status === "TBC" ? "To Be Confirmed" : "Awaiting review"}`}</p>
                {typeof booking.customer_home_address === "string" && booking.customer_home_address && <p className="text-sm"><strong>Supplied home address:</strong> {booking.customer_home_address}</p>}
                {booking.customer_home_address && !booking.customer_id ? <p className="text-sm text-amber-900">Customer matching needs review. The supplied address is retained on this request.</p> : null}
                {quoteSummary && <p className="text-sm">Quote: {quoteSummary.state === "issued" && Date.parse(quoteSummary.expiresAt) <= Date.now() ? "expired" : quoteSummary.state.replaceAll("_", " ")} · deadline {deadlineText(quoteSummary.expiresAt)} UK time. {quoteSummary.state === "issued" && Date.parse(quoteSummary.expiresAt) > Date.now() ? quoteSummary.holdAvailability ? "Availability held until deadline." : "Subject to availability." : ""}</p>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={isBusy} onClick={() => setQuoteBookingId(booking.id)} className="rounded-xl bg-purple-800 px-3 py-3 font-semibold text-white">Quote / send confirmation link</button>
                  {quoteSummary?.state === "awaiting_operator" && <button type="button" disabled={isBusy} onClick={() => void workflowAction(booking,"approve")} className="rounded-xl bg-green-700 px-3 py-3 font-bold text-white">Confirm accepted booking — then assign driver</button>}
                  {status !== "TBC" && <button type="button" disabled={isBusy} onClick={() => void workflowAction(booking,"hold")} className="rounded-xl border border-purple-600 px-3 py-3 font-semibold">Mark TBC</button>}
                  {quoteSummary && ["issued","recheck_requested","awaiting_operator"].includes(quoteSummary.state) && <button type="button" disabled={isBusy} onClick={() => void workflowAction(booking,"withdraw")} className="rounded-xl border px-3 py-3">Withdraw quote link</button>}
                </div>
              </div>}
              {status === "Scheduled" && !driver && <button type="button" disabled={isBusy} onClick={e => { e.stopPropagation(); void workflowAction(booking,"hold"); }} className="mt-3 rounded-xl border border-purple-600 px-3 py-2 text-sm font-semibold">Mark TBC</button>}
              {status === "Scheduled" ? (
                <div
                  className="mt-3 rounded-xl border border-slate-300 bg-slate-50 p-3"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="mb-2 text-sm font-bold text-slate-900">
                    {driver ? "Reassign driver" : "Assign driver"}
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      value={selectedDriverId}
                      onChange={(event) =>
                        setAssignmentChoices((current) => ({
                          ...current,
                          [booking.id]: event.target.value,
                        }))
                      }
                      className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Choose an active driver</option>
                      {bookingDrivers.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name}
                          {option.dispatch_method === "subcontractor_sms" ? " (Subcontractor)" : ""}
                          {option.current_vehicle || option.default_vehicle
                            ? ` — ${option.current_vehicle || option.default_vehicle}`
                            : ""}
                        </option>
                      ))}
                    </select>
                    {selectedSubcontractor && (!acceptedSubcontractor || selectedSubcontractor.id !== assignedSubcontractor?.id) ? (
                      <button
                        type="button"
                        disabled={isBusy || !selectedSubcontractor.driver_phone?.trim()}
                        onClick={() => {
                          const message = [
                            `${businessDisplayName.toUpperCase()} — JOB OFFER`,
                            ...jobSummary,
                            "Please reply to say whether you can take this job.",
                          ].join("\n\n");
                          window.location.href = smsHref(selectedSubcontractor.driver_phone ?? "", message);
                        }}
                        className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                      >
                        Text subcontractor offer
                      </button>
                    ) : null}
                    <button
                      onClick={() =>
                        void assignBookingToDriver(
                          booking,
                          selectedDriverId
                        )
                      }
                      disabled={isBusy || !selectedDriverId || sameAssignedDriver}
                      className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {isBusy ? "Assigning..." : sameAssignedDriver ? "Already assigned" : selectedSubcontractor ? "Record acceptance" : driver ? "Reassign driver" : "Assign driver"}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {expanded && (
              <div className="mt-4 border-t pt-4">
                <div className="mb-3 text-sm font-semibold text-slate-900">
                
                  Compliance / Job details
                </div>

                <div className="grid grid-cols-1 gap-2 text-sm text-slate-700 sm:grid-cols-2">
                  <div>
                    <span className="font-medium">Status:</span>{" "}
                    {displayOrDash(booking.status)}
                  </div>
                  <div>
                    <span className="font-medium">Payment:</span>{" "}
                    {displayOrDash(booking.payment_status)}
                  </div>

                  <div>
                    <span className="font-medium">Driver:</span>{" "}
                    <span className="font-semibold text-blue-700">
                      {displayOrDash(driver)}
                    </span>
                  </div>

                  <div>
                    <span className="font-medium">Vehicle:</span>{" "}
                    <span className="font-semibold text-purple-700">
                      {displayOrDash(vehicle)}
                    </span>
                  </div>

                  <div>
                    <span className="font-medium">Passengers:</span>{" "}
                    {passengers === null ? "—" : passengers}
                  </div>
                  <div>
                    <span className="font-medium">Distance:</span>{" "}
                    {distanceMiles === null ? "—" : `${distanceMiles} miles`}
                  </div>

                  {via ? (
                    <div>
                      <span className="font-medium">Via:</span> {via}
                    </div>
                  ) : null}

                  {journeyType ? (
                    <div>
                      <span className="font-medium">Journey type:</span>{" "}
                      {journeyType}
                    </div>
                  ) : null}

                  <div>
                    <span className="font-medium">Large bags:</span>{" "}
                    {bagsLarge === null ? "—" : bagsLarge}
                  </div>
                  <div>
                    <span className="font-medium">Small bags:</span>{" "}
                    {bagsSmall === null ? "—" : bagsSmall}
                  </div>

                  <div>
                    <span className="font-medium">Local authority:</span>{" "}
                    {displayOrDash(localAuthority)}
                  </div>
                  <div>
                    <span className="font-medium">Created:</span>{" "}
                    {booking.created_at ? fmtDateTime(booking.created_at) : "—"}
                  </div>

                  <div className="sm:col-span-2">
                    <span className="font-medium">Booking ID:</span> {booking.id}
                  </div>

                  <div className="sm:col-span-2">
                    <span className="font-medium">Notes:</span> {displayOrDash(notes)}
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {!compact && (
       <div
  className="mt-4 sticky bottom-0 z-10 border-t bg-white pt-3 pb-2 flex flex-wrap gap-2"
  onClick={stopCardToggle}
>
 <label
  className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm"
  onClick={(e) => e.stopPropagation()}
>
  <input
    type="checkbox"
    checked={isSelected}
    onChange={() => toggleBookingSelection(booking.id)}
   onClick={(e) => e.stopPropagation()}
  />
	  Select for document
</label>

<Link
  href={`/edit/${booking.id}`}
  className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
>
  Edit
</Link>

{phone ? (
  <a
    href={telHref(phone)}
    className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
  >
                Call
              </a>
            ) : null}

            {assignedSubcontractor ? (
              status === "Scheduled" && acceptedSubcontractor ? (
                <button
                  type="button"
                  disabled={!subcontractorPhone}
                  onClick={(e) => {
                    e.stopPropagation();
                    const message = [
                      `${businessDisplayName.toUpperCase()} — CONFIRMED JOB`,
                      ...jobSummary,
                    ].filter(Boolean).join("\n\n");
                    window.location.href = smsHref(subcontractorPhone, message);
                  }}
                  className="rounded-xl bg-indigo-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  Text subcontractor job details
                </button>
              ) : null
            ) : assignedDriver ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();

                  if (!driverPhone) return;

                  const link = new URL("/driver-login", window.location.origin);
                  const message = `${businessDisplayName}: open your driver dashboard to view your jobs. ${link}`;

                  window.location.href = smsHref(driverPhone, message);
                }}
                disabled={!driverPhone}
                className="rounded-xl bg-indigo-600 px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                Text driver login reminder
              </button>
            ) : null}

            <button
              onClick={(e) => {
                e.stopPropagation();

                if (!phone) return;

                const returnNote = isOutboundLeg
                  ? `

Please note: The driver for your return journey may be different. Full return details will be confirmed separately.`
                  : "";

                const customerMessage = `${businessDisplayName.toUpperCase()}

Your booking is confirmed.

When:
${fmtDateTime(when)}

From:
${displayOrDash(pickup)}

To:
${displayOrDash(dropoff)}

Driver:
${driver || "To be confirmed"}

Driver Contact:
${driverPhone || "Will be provided prior to pickup"}

Vehicle:
${vehicle || "To be confirmed"}${returnNote}`;

                window.location.href = `sms:${phone.replace(/\s+/g, "")}?body=${encodeURIComponent(customerMessage)}`;
              }}
              disabled={!phone}
              className="rounded-xl bg-slate-700 px-3 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              Text customer job details
            </button>

            {status === "Scheduled" ? (
              <button
                onClick={() => void updateBooking(booking.id, { status: "POB" })}
                disabled={isBusy}
                className="rounded-xl bg-amber-500 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                Mark POB
              </button>
            ) : null}

            {phone ? (
              <a
                href={smsHref(phone)}
                className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
              >
                Send Text to Customer
              </a>
            ) : null}

            {pickup ? (
              <a
                href={mapHref(pickup)}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
              >
                Pickup map
              </a>
            ) : null}

            {dropoff ? (
              <a
                href={mapHref(dropoff)}
                target="_blank"
                rel="noreferrer"
                className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
              >
                Dropoff map
              </a>
            ) : null}
{isTentative(status) && quoteSummary?.state !== "declined" ? (
  <div className="mb-3 rounded-2xl border-2 border-amber-500 bg-amber-100 p-3 shadow-md">
    <div className="mb-2 text-center text-xs font-black uppercase tracking-wide text-amber-950">
      {status === "TBC" ? "To Be Confirmed" : "Review this request"}
    </div>
    <div className="flex gap-2">
    {booking.request_intent !== "enquiry" || status === "TBC" ? <button
      onClick={() => void (quoteSummary?.state === "awaiting_operator" ? workflowAction(booking, "approve") : acceptBookingRequest(booking))}
      disabled={isBusy}
      className="flex-1 rounded-xl bg-green-700 px-4 py-3 text-base font-bold text-white shadow disabled:opacity-60"
    >
      {isBusy ? "Working..." : quoteSummary?.state === "awaiting_operator" ? "CONFIRM ACCEPTED BOOKING" : status === "TBC" ? "CONFIRM BOOKING" : "ACCEPT REQUEST"}
    </button> : null}

    <button
      onClick={() => void rejectBookingRequest(booking)}
      disabled={isBusy}
      className="flex-1 rounded-xl bg-red-700 px-4 py-3 text-base font-bold text-white shadow disabled:opacity-60"
    >
      {isBusy ? "Working..." : "REJECT REQUEST"}
    </button>
    </div>
  </div>
) : null}
            {!tentative && status !== "Completed" && status !== "Rejected" ? (
              <button
                onClick={() =>
                  void updateBooking(booking.id, {
                    status: "Completed",
                    payment_status: "Unpaid",
                  })
                }
                disabled={isBusy}
                className="rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
        
                Complete (Unpaid)
              </button>
            ) : null}

            {!tentative && status !== "Completed" && status !== "Rejected" ? (
              <button
                onClick={() =>
                  void updateBooking(booking.id, {
                    status: "Completed",
                    payment_status: "Paid",
                  })
                }
                disabled={isBusy}
                className="rounded-xl bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                Complete & Paid
              </button>
            ) : null}

            {expanded && status === "Completed" && paymentStatus !== "Paid" ? (
              <button
                onClick={() => void onMarkPaid(booking.id)}
                disabled={isBusy}
                className="rounded-xl bg-blue-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                Mark paid
              </button>
            ) : null}

            {status !== "Cancelled" &&
            status !== "Rejected" &&
            status !== "Completed" ? (
              <button
                onClick={() => void onCancel(booking.id)}
                disabled={isBusy}
                className="rounded-xl bg-rose-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                Cancel
              </button>
            ) : expanded ? (
              <button
                onClick={() =>
                  void updateBooking(booking.id, { status: "Scheduled" })
                }
                disabled={isBusy}
                className="rounded-xl bg-slate-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                Restore booking
              </button>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-6">
      {quoteBookingId && <BookingQuoteEditor key={quoteBookingId}
        journeys={bookings.filter(b => { const selected = bookings.find(x => x.id === quoteBookingId); return b.id === quoteBookingId || (!!selected?.return_group_id && b.return_group_id === selected.return_group_id); }).sort((a,b) => getWhenMs(a)-getWhenMs(b))}
        businessName={businessDisplayName} onClose={() => setQuoteBookingId(null)} onSaved={() => loadBookings(false)} />}
      {completedFlash ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="completed-job-title"
        >
          <div className="w-full max-w-lg rounded-3xl border-4 border-green-500 bg-green-50 p-8 text-center shadow-2xl">
            <div
              id="completed-job-title"
              className="text-3xl font-bold text-green-700"
            >
              ✓ JOB COMPLETED
            </div>
            <div className="mt-4 text-xl font-semibold">
              {completedFlash.passenger_name}
            </div>
            <div className="mt-2 text-sm text-slate-700">
              {completedFlash.pickup_address}
            </div>
            <div className="text-sm text-slate-700">
              {completedFlash.dropoff_address}
            </div>
            <button
              autoFocus
              onClick={() => {
                window.sessionStorage.removeItem("myWayCarsCompletedFlash");
                setCompletedFlash(null);
              }}
              className="mt-6 rounded-xl bg-green-700 px-8 py-3 text-lg font-bold text-white shadow"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
      <div className="mx-auto max-w-5xl space-y-6">
        {dispatchAttentionCount > 0 ? (
          <button
            onClick={() => {
              setSearchTerm("");
              setStatusFilter("Needs Action");
              scrollToRefWithOffset(bookingFiltersRef, 24);
            }}
            className="w-full rounded-2xl border-2 border-red-500 bg-red-50 p-4 text-left font-bold text-red-800 shadow"
          >
            DRIVER ACTION REQUIRED — {dispatchAttentionCount} booking
            {dispatchAttentionCount === 1 ? " needs" : "s need"} review. Tap to open Needs Action.
          </button>
        ) : null}
        {selectedBookings.length > 0 && (
  <div className="rounded-3xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
    <div className="font-semibold text-slate-900">
      {selectedBookings.length} booking
      {selectedBookings.length !== 1 ? "s" : ""} selected
    </div>

    <div className="text-sm text-slate-600">
      Total value: £{selectedTotal.toFixed(2)}
    </div>
    {selectedInvoiced.length > 0 && <p role="alert" className="mt-2 rounded bg-red-100 p-2 font-semibold text-red-800">
      {selectedInvoiced.length} selected journey{selectedInvoiced.length === 1 ? " is" : "s are"} already on an invoice, including {selectedInvoiced[0].number}. Open the existing invoice or remove those journeys from the selection.
    </p>}
    {invoiceStatusError && <p role="alert" className="mt-2 rounded bg-red-100 p-2 font-semibold text-red-800">{invoiceStatusError}</p>}

    <div className="mt-3 flex flex-wrap gap-2">



<label className="flex items-center gap-2 text-sm">
  <input
    type="checkbox"
    checked={showPassengerNames}
    onChange={(e) => {
      setShowPassengerNames(e.target.checked);

      localStorage.setItem(
        "showPassengerNames",
        String(e.target.checked)
      );
    }}
  />
  Show Passenger Names
</label>

<button
  onClick={() => {
    if (selectedInvoiced.length > 0) return;
    const ids = selectedBookings.join(",");

    window.location.href =
      `/receipt-multi?ids=${ids}` +
      `&type=invoice` +
      `&showPassengers=${showPassengerNames}`;
  }}
  disabled={selectedInvoiced.length > 0 || Boolean(invoiceStatusError)}
  className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white"
>
  Generate Invoice
</button>

<button
  onClick={() => {
    const ids = selectedBookings.join(",");
    window.location.href = `/receipt-multi?ids=${ids}&type=receipt`;
  }}
  disabled={selectedRows.some(row => String(row.payment_status).toLowerCase() !== "paid")}
  className="rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white"
>
  Generate Receipt
</button>

<button
  onClick={() => {
    const ids = selectedBookings.join(",");
    window.location.href =
      `/receipt-multi?ids=${ids}` +
      `&type=summary&showPassengers=true`;
  }}
  className="rounded-xl bg-purple-700 px-4 py-2 text-sm font-medium text-white"
>
  Booking Summary / PDF
</button>

      <button
        onClick={() => setSelectedBookings([])}
        className="rounded-xl bg-slate-500 px-4 py-2 text-sm font-medium text-white"
      >
        Clear
      </button>
    </div>
  </div>
)}
        {customerResponses.length > 0 && <section aria-label="Customer quote responses requiring action" className="rounded-2xl border-2 border-blue-600 bg-blue-50 p-4 text-blue-950">
          <h2 className="text-lg font-bold">Customer responses — action required</h2>
          <ul className="mt-2 space-y-1">{customerResponses.map(({ booking, action, declined }) => <li key={booking.return_group_id || booking.id} className="text-sm"><strong>{getName(booking)}</strong> · {fmtDateTime(getWhen(booking))} · {declined ? "Quote declined — review enquiry" : action}{booking.return_group_id ? " (linked journeys)" : ""}</li>)}</ul>
          <div className="mt-3 flex flex-wrap gap-2">
            {customerResponses.some(response => !response.declined) && <button type="button" onClick={() => reviewCustomerResponses("Customer accepted")} className="rounded-xl bg-blue-700 px-4 py-2 font-bold text-white">Review customer-accepted bookings ({customerResponses.filter(response => !response.declined).length})</button>}
            {customerResponses.some(response => response.declined) && <button type="button" onClick={() => reviewCustomerResponses("Customer declined")} className="rounded-xl border border-slate-400 bg-white px-4 py-2 font-semibold">Review declined quotes ({customerResponses.filter(response => response.declined).length})</button>}
          </div>
        </section>}
        <PersonalDiaryStrip bookings={bookings} driverNames={allDrivers.map(driver => driver.name)} />
        <div className="rounded-3xl bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
<div>
  <h1 className="text-2xl font-bold text-slate-900">
    {businessDisplayName}
  </h1>

  <p className="text-sm text-slate-600">
    Booking dashboard
  </p>

  <div className="mt-2 text-sm font-medium text-slate-700">
    {nowMs ? new Date(nowMs).toLocaleDateString("en-GB", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
    }) : ""}
  </div>

  <div className="text-lg font-bold text-slate-900">
    {nowMs ? new Date(nowMs).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }) : ""}
  </div>
</div>

            <div className="flex flex-wrap gap-2">
              <Link
                href="/add"
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white"
                
              >
                Add booking
              </Link>
<Link
  href="/calendar"
  className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900"
>
  Calendar view
</Link>
              <Link
                href="/customers"
                className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900"
              >
                Customers
              </Link>
              <Link
                href="/billing"
                className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900"
              >
                Billing
              </Link>

              <Link
                href="/business-setup"
                className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900"
              >
                Business setup
              </Link>
              <Link
                href="/subscription"
                className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900"
              >
                Subscription
              </Link>

              <button
                onClick={() => void onRefresh()}
                disabled={refreshing}
                className="rounded-xl bg-slate-200 px-4 py-2 text-sm font-medium text-slate-900 disabled:opacity-60 active:scale-95 active:shadow-inner transition"
              >
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
              <OperatorLogoutButton />
        <OperatorPushNotifications />
            </div>
          </div>
        </div>

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <div className="mb-2 text-lg font-semibold text-slate-900">
            Dashboard
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            <div className="rounded-xl bg-slate-100 px-4 py-3">
              <div className="text-slate-500">Jobs today</div>
              <div className="text-lg font-bold text-slate-900">
                {dashboardStats.jobs}
              </div>
            </div>

            <div className="rounded-xl bg-slate-100 px-4 py-3">
              <div className="text-slate-500">Revenue</div>
              <div className="text-lg font-bold text-slate-900">
                {new Intl.NumberFormat("en-GB", {
                  style: "currency",
                  currency: "GBP",
                }).format(dashboardStats.revenue)}
              </div>
            </div>

            <div className="rounded-xl bg-amber-50 px-4 py-3">
              <div className="text-amber-700">Unpaid</div>
              <div className="text-lg font-bold text-amber-800">
                {new Intl.NumberFormat("en-GB", {
                  style: "currency",
                  currency: "GBP",
                }).format(dashboardStats.unpaid)}
              </div>
            </div>
          </div>
        </section>

        {linkedBookings.length > 0 && (
          <section
            ref={linkedSectionRef}
            className="rounded-3xl border border-indigo-300 bg-indigo-50 p-5 shadow-sm"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-lg font-semibold text-indigo-900">
                Linked return journey
              </div>

              <button
                onClick={() => {
                  setCardModes((current) => {
                    const next = { ...current };

                    linkedBookings.forEach((booking) => {
                      next[booking.id] = "compact";
                    });

                    return next;
                  });

                  setSelectedReturnGroupId(null);
                }}
                className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-medium text-white"
              >
                Clear
              </button>
            </div>

            <div className="space-y-4">
              {linkedBookings.map((booking) => (
                <BookingCard
                  key={`linked-${booking.id}`}
                  booking={booking}
                  forceExpanded
                />
              ))}
            </div>
          </section>
        )}

        {focusBookingId ? (
        <section id="focused-booking" ref={editedBookingRef}>
<div className="mb-3 flex items-center justify-between gap-3">
  <div className="text-xl font-bold text-slate-900">
    Edited Booking
  </div>

  <Link
    href="/dashboard"
    className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
  >
    Clear
  </Link>
</div>

            {bookings.find((booking) => booking.id === focusBookingId) ? (
              <BookingCard
                booking={bookings.find((booking) => booking.id === focusBookingId)!}
                forceExpanded
              />
            ) : (
              <div className="rounded-3xl border border-slate-200 bg-slate-50 p-5 shadow-sm">
                <div className="text-sm text-slate-600">
                  Edited booking not found.
                </div>
              </div>
            )}
          </section>
        ) : nextJob ? (
          <section id="next-job">
            <div className="mb-3 text-xl font-bold text-slate-900">
              {(nextJob?.status ?? "Scheduled").toString() === "POB"
                ? "Current Job"
                : "Next Job"}
            </div>

            <BookingCard
              booking={nextJob}
              forceExpanded
              highlightClash={selectedClashBookingIds.includes(nextJob.id)}
            />
          </section>
        ) : (
          <section className="rounded-3xl border border-slate-200 bg-slate-50 p-5 shadow-sm">
            <div className="text-lg font-semibold text-slate-900">
              You’re clear
            </div>
            <p className="mt-1 text-sm text-slate-600">
              No upcoming scheduled jobs found.
            </p>
          </section>
        )}

        <section ref={clashSectionRef} className="rounded-3xl bg-white p-5 shadow-sm">
          {detectedClashes.length > 0 && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
              <div>
                ⚠ {detectedClashes.length} scheduling issue
                {detectedClashes.length > 1 ? "s" : ""}: {clashSummaryText}
              </div>

              <button
                onClick={() => {
                  const clashIds = detectedClashes.flatMap((c) => c.bookingIds);
                  setSearchTerm("");
                  setStatusFilter("All");
                  setSelectedClashBookingIds([...new Set(clashIds)]);

                  requestAnimationFrame(() => {
                    linkedSectionRef.current?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  });
                }}
                className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700"
              >
                View
              </button>
            </div>
          )}

          {selectedClashBookingIds.length > 0 && (
            <div className="mb-4">
              <button
                onClick={() => {
                  setSelectedClashBookingIds([]);
                }}
                className="rounded-xl bg-slate-200 px-3 py-2 text-sm font-medium text-slate-900"
              >
                ← Back to all bookings
              </button>
            </div>
          )}

          {selectedClashBookingIds.length > 0 && detectedClashes.length > 0 && (
            <div className="mb-4 space-y-3">
              {detectedClashes
                .filter((c) =>
                  c.bookingIds.some((id) => selectedClashBookingIds.includes(id))
                )
                .map((clash) => (
                  <div
                    key={clash.key}
                    className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    <div className="mb-2 font-medium">
                      {clash.type} clash{" "}
                      {clash.sameDriver
                        ? "— same driver"
                        : clash.unassigned
                        ? "— unassigned driver"
                        : "— jobs close together"}
                    </div>

                    <div className="mb-3 space-y-2">
                      {clash.bookingIds.map((id, index) => {
                        const booking = bookings.find((b) => b.id === id);
                        if (!booking) return null;

                        return (
                          <div
                            key={id}
                            className="rounded-lg border border-amber-200 bg-white/70 p-2"
                          >
                            <div className="font-semibold">
                              {index + 1}) {getName(booking)}
                            </div>
                            <div>{fmtDateTime(getWhen(booking))}</div>
                            <div>From: {getPickup(booking) || "—"}</div>
                            <div>To: {getDropoff(booking) || "—"}</div>
                            <div>Driver: {getDriver(booking) || "Unassigned"}</div>
                            <div className="text-xs text-slate-500">
                              ID: {booking.id.slice(0, 8)}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setStatusFilter("All");
                          setSearchTerm("");
                          setSelectedClashBookingIds(clash.bookingIds);
                          scrollToRefWithOffset(offendingBookingsRef, 515);
                        }}
                        className="rounded-lg bg-slate-700 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800"
                      >
                        Show this clash group
                      </button>

                      <button
                        onClick={async () => {
                          await markClashResolved(clash.key, clash.bookingIds);

                          const remainingIds = detectedClashes
                            .filter((c) => c.key !== clash.key)
                            .flatMap((c) => c.bookingIds);

                          setSelectedClashBookingIds([...new Set(remainingIds)]);
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                      >
                        ✔ Mark resolved
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          )}

          {selectedClashBookingIds.length > 0 &&
            bookings.some(
              (booking) =>
                selectedClashBookingIds.includes(booking.id) &&
                (booking.status ?? "Scheduled").toString() !== "Cancelled" &&
                (booking.status ?? "Scheduled").toString() !== "Completed"
            ) && (
              <div ref={offendingBookingsRef} className="mb-6">
                <div className="mb-3 text-base font-semibold text-slate-900">
                  Offending bookings
                </div>

                <div className="space-y-4">
                  {bookings
                    .filter(
                      (booking) =>
                        selectedClashBookingIds.includes(booking.id) &&
                        (booking.status ?? "Scheduled").toString() !== "Cancelled" &&
                        (booking.status ?? "Scheduled").toString() !== "Completed"
                    )
                    .sort((a, b) => getWhenMs(a) - getWhenMs(b))
                    .map((booking) => (
                      <BookingCard
                        key={`clash-top-${booking.id}`}
                        booking={booking}
                        highlightClash
                      />
                    ))}
                </div>
              </div>
            )}

          {unpaidTotal > 0 ? (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-800">
              Unpaid total:{" "}
              {new Intl.NumberFormat("en-GB", {
                style: "currency",
                currency: "GBP",
              }).format(unpaidTotal)}
            </div>
          ) : null}

          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div className="mb-1 font-semibold text-slate-800">Today</div>
            <div className="flex gap-4 text-slate-700">
              <span>Jobs: {todayStats.jobs}</span>
              <span>
                Revenue:{" "}
                {new Intl.NumberFormat("en-GB", {
                  style: "currency",
                  currency: "GBP",
                }).format(todayStats.revenue)}
              </span>
              <span>
                Unpaid:{" "}
                {new Intl.NumberFormat("en-GB", {
                  style: "currency",
                  currency: "GBP",
                }).format(todayStats.unpaid)}
              </span>
            </div>
          </div>

          <div className="mb-4">
            <label className="mb-2 block text-sm font-semibold text-slate-700">
              Search bookings
            </label>

            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-5 w-5"
                >
                  <circle cx="11" cy="11" r="8"></circle>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
              </span>

              <input
                type="text"
                placeholder="Search by passenger, driver, phone, address or notes"
                value={searchTerm}
                onChange={(e) => {
                  const value = e.target.value;
                  setSearchTerm(value);

                  if (value.trim()) setStatusFilter("All");
                }}
                className="w-full rounded-2xl border-2 border-slate-300 bg-white py-3 pl-10 pr-4 text-base shadow-sm outline-none placeholder:text-slate-400 focus:border-slate-500"
              />
            </div>
          </div>

          <div
            ref={bookingFiltersRef}
            className="sticky top-0 z-20 mb-4 flex flex-wrap gap-2 bg-white py-2"
          >
            {[
              "All",
              "Upcoming",
              "Needs Action",
              "Customer accepted",
              "Customer declined",
              "Enquiries",
              "TBC",
              "Pending Approval",
              "Completed",
              "Unpaid",
              "Cancelled",
            ].map((value) => (
              <button
                key={value}
                onClick={() => setStatusFilter(value)}
                className={`rounded-xl px-3 py-2 text-sm font-medium ${
                  statusFilter === value
                    ? "bg-slate-900 text-white"
                    : "bg-slate-200 text-slate-900"
                }`}
              >
                {value}
              </button>
            ))}
          </div>

          {errorMessage ? (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              {errorMessage}
            </div>
          ) : null}


          {loading ? (
            <div className="text-sm text-slate-600">Loading bookings...</div>
          ) : filteredBookings.length === 0 ? (
            <div className="text-sm text-slate-600">
              {matchedDriverSearch
                ? `No booking cards are assigned to ${matchedDriverSearch.name}. Older jobs can only be found where that driver's name or phone number was saved on the booking.`
                : "No bookings found."}
            </div>
          ) : (
            <div className="space-y-4">
              {filteredBookings.map((booking) => (
                <BookingCard
                  key={booking.id}
                  booking={booking}
                  highlightClash={selectedClashBookingIds.includes(booking.id)}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      <Link
        href="/add"
        className="fixed bottom-6 right-6 z-50 rounded-full bg-slate-900 px-5 py-4 text-sm font-semibold text-white shadow-lg hover:bg-slate-800 sm:hidden"
      >
        + Add booking
      </Link>
    </main>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="p-4">Loading dashboard...</div>}>
      <DashboardContent />
    </Suspense>
  );
}
