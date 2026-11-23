"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";

const supabase = getSupabase();

type BillingDocument = {
  id: string;
  document_type: "invoice" | "receipt";
  document_number: string;
  status: "created" | "sent" | "void" | "superseded";
  payment_status: "unpaid" | "part_paid" | "paid";
  issue_date: string;
  total_amount: number;
  sent_at: string | null;
  paid_at: string | null;
  document_snapshot: { bill_to_name?: string } | null;
  supersedes_document_id: string | null;
};

type DocumentBooking = {
  document_id: string;
  booking_id: string;
  line_position: number;
  line_amount: number;
  booking_snapshot: { account_name?: string; passenger_name?: string; pickup_datetime?: string; pickup_address?: string; dropoff_address?: string } | null;
};

type Filter =
  | "all"
  | "created"
  | "sent"
  | "unpaid"
  | "paid"
  | "receipts-needed"
  | "history";

export default function BillingPage() {
  const [documents, setDocuments] = useState<BillingDocument[]>([]);
  const [links, setLinks] = useState<DocumentBooking[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError("");

      try {
        async function allPages(table: "billing_documents" | "billing_document_bookings", columns: string) {
          const rows: any[] = [];
          for (let offset = 0; offset < 20000; offset += 1000) {
            const query = supabase.from(table).select(columns);
            const ordered = table === "billing_documents"
              ? query.order("id", { ascending: true })
              : query.order("document_id", { ascending: true }).order("booking_id", { ascending: true });
            const { data, error } = await ordered.range(offset, offset + 999);
            if (error) throw error;
            rows.push(...(data || []));
            if ((data || []).length < 1000) return rows;
          }
          throw new Error("Too many billing records to export safely. Contact support.");
        }
        const [documentData, linkData] = await Promise.all([
          allPages("billing_documents", "id,document_type,document_number,status,payment_status,issue_date,total_amount,sent_at,paid_at,document_snapshot,supersedes_document_id"),
          allPages("billing_document_bookings", "document_id,booking_id,line_position,line_amount,booking_snapshot"),
        ]);
        setDocuments(documentData as BillingDocument[]);
        setLinks(linkData as DocumentBooking[]);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load billing information."
        );
      } finally {
        setLoading(false);
      }
    }

    void load();
  }, []);

  const bookingIdsByDocument = useMemo(() => {
    const map = new Map<string, string[]>();

    for (const row of [...links].sort(
      (a, b) => a.line_position - b.line_position
    )) {
      const existing = map.get(row.document_id) || [];
      existing.push(row.booking_id);
      map.set(row.document_id, existing);
    }

    return map;
  }, [links]);

  const activeReceiptBookingSets = useMemo(() => {
    const sets = new Set<string>();

    for (const document of documents) {
      if (
        document.document_type !== "receipt" ||
        document.status === "void" ||
        document.status === "superseded"
      ) {
        continue;
      }

      const ids = bookingIdsByDocument.get(document.id) || [];

      if (ids.length > 0) {
        sets.add([...ids].sort().join(","));
      }
    }

    return sets;
  }, [documents, bookingIdsByDocument]);

  const paidBookingsNeedingReceipt = useMemo(
    () =>
      documents.filter((document) => {
        if (
          document.document_type !== "invoice" ||
          document.payment_status !== "paid" ||
          document.status === "void" ||
          document.status === "superseded"
        ) {
          return false;
        }

        const ids = bookingIdsByDocument.get(document.id) || [];

        if (ids.length === 0) return false;

        return !activeReceiptBookingSets.has(
          [...ids].sort().join(",")
        );
      }),
    [documents, bookingIdsByDocument, activeReceiptBookingSets]
  );

  const activeDocuments = useMemo(
    () =>
      documents.filter(
        (doc) => doc.status !== "void" && doc.status !== "superseded"
      ),
    [documents]
  );

  const visibleDocuments = useMemo(() => {
    if (filter === "receipts-needed") return [];
    if (filter === "history") return documents.filter(doc => ["void", "superseded"].includes(doc.status));

    if (filter === "created") {
      return activeDocuments.filter((doc) => doc.status === "created");
    }

    if (filter === "sent") {
      return activeDocuments.filter((doc) => doc.status === "sent");
    }

    if (filter === "unpaid") {
      return activeDocuments.filter(
        (doc) =>
          doc.document_type === "invoice" &&
          doc.payment_status !== "paid"
      );
    }

    if (filter === "paid") {
      return activeDocuments.filter(
        (doc) =>
          doc.document_type === "invoice" &&
          doc.payment_status === "paid"
      );
    }

    return activeDocuments;
  }, [activeDocuments, filter]);

  const counts = {
    created: activeDocuments.filter((doc) => doc.status === "created").length,
    sent: activeDocuments.filter((doc) => doc.status === "sent").length,
    unpaid: activeDocuments.filter(
      (doc) =>
        doc.document_type === "invoice" &&
        doc.payment_status !== "paid"
    ).length,
    paid: activeDocuments.filter(
      (doc) =>
        doc.document_type === "invoice" &&
        doc.payment_status === "paid"
    ).length,
    receiptsNeeded: paidBookingsNeedingReceipt.length,
  };

  function documentUrl(document: BillingDocument) {
    const ids = bookingIdsByDocument.get(document.id) || [];

    return `/receipt-multi?document_id=${encodeURIComponent(document.id)}&type=${document.document_type}`;
  }

  function money(value: number | string | null | undefined) {
    return `£${Number(value || 0).toFixed(2)}`;
  }
  function downloadRegister() {
    const cell = (value: unknown) => {
      const raw = String(value ?? "");
      const safe = /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replaceAll('"', '""')}"`;
    };
    const rows = [["Document", "Type", "Status", "Payment", "Date", "Customer", "Journey date", "From", "To", "Journey amount", "Document total", "Booking ID", "Replaces ID"]];
    for (const doc of documents) {
      const journeys = links.filter(line => line.document_id === doc.id);
      for (const line of journeys.length ? journeys : [null]) {
        const snapshot = line?.booking_snapshot;
        rows.push([doc.document_number, doc.document_type, doc.status, doc.payment_status, doc.issue_date,
          doc.document_snapshot?.bill_to_name || snapshot?.account_name || snapshot?.passenger_name || "",
          snapshot?.pickup_datetime || "", snapshot?.pickup_address || "", snapshot?.dropoff_address || "",
          line ? String(line.line_amount) : "", String(doc.total_amount), line?.booking_id || "", doc.supersedes_document_id || ""]);
      }
    }
    const blob = new Blob(["\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a"); anchor.href = url;
    anchor.download = `my-way-cars-invoice-register-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click(); URL.revokeObjectURL(url);
  }
  async function discardDraft(id: string) {
    if (!window.confirm("Discard this draft? Its journeys can then be invoiced again.")) return;
    setBusy(id);
    const { error: discardError } = await supabase.rpc("discard_billing_draft", { requested_document_id: id });
    if (discardError) setError(discardError.message);
    else setDocuments(current => current.map(doc => doc.id === id ? { ...doc, status: "void" } : doc));
    setBusy("");
  }

  if (loading) {
    return <main className="p-6">Loading billing...</main>;
  }

  return (
    <main className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Billing</h1>
            <p className="mt-1 text-sm text-slate-600">
              Track invoices, receipts and payment status.
            </p>
          </div>

          <Link
            href="/dashboard"
            className="rounded-xl bg-slate-800 px-4 py-2 text-sm font-medium text-white"
          >
            Back to dashboard
          </Link>
          <button onClick={downloadRegister} disabled={Boolean(error)} className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Download invoice register CSV</button>
        </div>

        {error ? (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-4 text-red-800">
            {error}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <button
            onClick={() => setFilter("created")}
            className="rounded-2xl border bg-white p-4 text-left shadow-sm"
          >
            <div className="text-sm text-slate-500">Created</div>
            <div className="mt-1 text-3xl font-bold">{counts.created}</div>
          </button>

          <button
            onClick={() => setFilter("sent")}
            className="rounded-2xl border bg-white p-4 text-left shadow-sm"
          >
            <div className="text-sm text-slate-500">Sent</div>
            <div className="mt-1 text-3xl font-bold">{counts.sent}</div>
          </button>

          <button
            onClick={() => setFilter("unpaid")}
            className="rounded-2xl border bg-white p-4 text-left shadow-sm"
          >
            <div className="text-sm text-slate-500">Unpaid invoices</div>
            <div className="mt-1 text-3xl font-bold">{counts.unpaid}</div>
          </button>

          <button
            onClick={() => setFilter("paid")}
            className="rounded-2xl border bg-white p-4 text-left shadow-sm"
          >
            <div className="text-sm text-slate-500">Paid invoices</div>
            <div className="mt-1 text-3xl font-bold">{counts.paid}</div>
          </button>

          <button
            onClick={() => setFilter("receipts-needed")}
            className="rounded-2xl border bg-white p-4 text-left shadow-sm"
          >
            <div className="text-sm text-slate-500">Receipts needed</div>
            <div className="mt-1 text-3xl font-bold">
              {counts.receiptsNeeded}
            </div>
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFilter("all")}
            className={`rounded-xl px-4 py-2 text-sm font-medium ${
              filter === "all"
                ? "bg-slate-900 text-white"
                : "bg-white text-slate-800"
            }`}
          >
            All documents
          </button>
          <button onClick={() => setFilter("history")} className={`rounded-xl px-4 py-2 text-sm font-medium ${filter === "history" ? "bg-slate-900 text-white" : "bg-white text-slate-800"}`}>Corrected / discarded history</button>
          <input aria-label="Search invoice number or customer" placeholder="Search number or customer" value={search} onChange={e => setSearch(e.target.value)} className="rounded-xl border bg-white px-3 py-2 text-sm" />
        </div>

        {filter === "receipts-needed" ? (
          <section className="rounded-3xl border bg-white p-5 shadow-sm">
            <h2 className="text-xl font-bold">
              Paid invoices needing a receipt
            </h2>

            {paidBookingsNeedingReceipt.length === 0 ? (
              <p className="mt-4 text-sm text-slate-600">
                No paid invoices currently need a receipt.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {paidBookingsNeedingReceipt.map((invoice) => {
                  const ids = bookingIdsByDocument.get(invoice.id) || [];

                  return (
                    <div
                      key={invoice.id}
                      className="rounded-2xl border p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold">
                            {invoice.document_number}
                          </div>

                          <div className="mt-1 text-sm text-slate-600">
                            Paid invoice
                            {" · "}
                            {ids.length} booking
                            {ids.length === 1 ? "" : "s"}
                          </div>

                          <div className="mt-2 font-semibold">
                            {money(invoice.total_amount)}
                          </div>
                        </div>

                        <Link
                          href={`/receipt-multi?ids=${encodeURIComponent(
                            ids.join(",")
                          )}&type=receipt`}
                          className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-medium text-white"
                        >
                          Create receipt
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <section className="rounded-3xl border bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold">
                {filter === "all"
                  ? "Billing documents"
                  : filter === "created"
                  ? "Created documents"
                  : filter === "sent"
                  ? "Sent documents"
                  : filter === "unpaid"
                  ? "Unpaid invoices"
                  : "Paid invoices"}
              </h2>

              <div className="text-sm text-slate-500">
                {visibleDocuments.length} document
                {visibleDocuments.length === 1 ? "" : "s"}
              </div>
            </div>

            {visibleDocuments.length === 0 ? (
              <p className="mt-4 text-sm text-slate-600">
                No billing documents in this category.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {visibleDocuments.filter(document => {
                  const first = links.find(line => line.document_id === document.id)?.booking_snapshot;
                  return `${document.document_number} ${document.document_snapshot?.bill_to_name || first?.account_name || first?.passenger_name || ""}`.toLowerCase().includes(search.toLowerCase());
                }).map((document) => {
                  const ids = bookingIdsByDocument.get(document.id) || [];
                  const journeys = links.filter(line => line.document_id === document.id).sort((a,b) => a.line_position - b.line_position);
                  const first = journeys[0]?.booking_snapshot;
                  const customerName = document.document_snapshot?.bill_to_name || first?.account_name || first?.passenger_name || "Customer";

                  return (
                    <div
                      key={document.id}
                      className="rounded-2xl border p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="text-lg font-bold">
                            {document.document_number}
                          </div>
                          <div className="font-medium">{customerName}</div>

                          <div className="mt-1 text-sm text-slate-600">
                            {document.document_type === "invoice"
                              ? "Invoice"
                              : "Receipt"}
                            {" · "}
                            {new Date(
                              `${document.issue_date}T00:00:00`
                            ).toLocaleDateString("en-GB")}
                          </div>

                          <div className="mt-2 flex flex-wrap gap-2 text-sm">
                            <span className="rounded-full bg-slate-100 px-3 py-1">
                              {document.status === "sent"
                                ? "Sent"
                                : document.status === "superseded" ? "Superseded — do not pay" : document.status === "void" ? "Voided — do not pay" : "Created, not marked sent"}
                            </span>

                            {document.document_type === "invoice" ? (
                              <span
                                className={`rounded-full px-3 py-1 ${
                                  document.payment_status === "paid"
                                    ? "bg-green-100 text-green-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {document.payment_status === "paid"
                                  ? "Paid"
                                  : document.payment_status === "part_paid"
                                  ? "Part paid"
                                  : "Unpaid"}
                              </span>
                            ) : null}

                            <span className="rounded-full bg-slate-100 px-3 py-1">
                              {ids.length} booking
                              {ids.length === 1 ? "" : "s"}
                            </span>
                          </div>

                          <div className="mt-3 text-lg font-semibold">
                            {money(document.total_amount)}
                          </div>
                          <ul className="mt-2 list-inside list-disc text-sm text-slate-600">{journeys.map(line => <li key={line.booking_id}>{line.booking_snapshot?.pickup_datetime ? new Date(line.booking_snapshot.pickup_datetime).toLocaleString("en-GB") : "Date unavailable"} · {line.booking_snapshot?.pickup_address || "Pickup unavailable"} to {line.booking_snapshot?.dropoff_address || "Destination unavailable"} · {money(line.line_amount)}</li>)}</ul>
                          {document.supersedes_document_id && <p className="mt-2 text-sm">Replaces <Link href={`/receipt-multi?document_id=${document.supersedes_document_id}&type=invoice`} className="text-blue-700 underline">earlier invoice</Link>.</p>}
                          {document.status === "superseded" && <p className="mt-2 text-sm">Replacement invoices: {documents.filter(next => next.supersedes_document_id === document.id).map(next => <Link key={next.id} href={documentUrl(next)} className="mr-2 text-blue-700 underline">{next.document_number}</Link>)}</p>}
                          {document.status === "sent" && document.document_type === "invoice" && document.payment_status === "unpaid" && ids.length > 1 && <Link href={`/billing/split?id=${document.id}`} className="mt-2 inline-block text-blue-700 underline">Split or rearrange journeys</Link>}
                          {document.status === "created" && <button disabled={busy === document.id} onClick={() => void discardDraft(document.id)} className="ml-3 text-red-700 underline disabled:opacity-50">Discard draft</button>}
                        </div>

                        {ids.length > 0 ? (
                          <Link
                            href={documentUrl(document)}
                            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white"
                          >
                            Open
                          </Link>
                        ) : (
                          <span className="text-sm text-red-600">
                            No linked booking
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
