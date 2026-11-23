"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";

type Journey = { booking_id: string; line_amount: number; line_position: number; booking_snapshot: {
  pickup_datetime?: string; pickup_address?: string; dropoff_address?: string; passenger_name?: string;
} };

function SplitContent() {
  const id = useSearchParams().get("id");
  const [number, setNumber] = useState("");
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacements, setReplacements] = useState<{ replacement_id: string; replacement_number: string }[]>([]);
  useEffect(() => {
    async function load() {
      if (!id) { setError("Invoice ID missing."); return; }
      const supabase = getSupabase();
      const { data: doc, error: docError } = await supabase.from("billing_documents")
        .select("document_number,document_type,status,payment_status")
        .eq("id", id).single();
      if (docError || !doc) { setError(docError?.message || "Invoice not found."); return; }
      if (doc.document_type !== "invoice" || doc.status !== "sent" || doc.payment_status !== "unpaid") {
        setError("Only an issued, unpaid invoice can be split here. Review any payment first."); return;
      }
      const { data, error: linesError } = await supabase.from("billing_document_bookings")
        .select("booking_id,line_amount,line_position,booking_snapshot").eq("document_id", id)
        .order("line_position", { ascending: true });
      if (linesError || !data || data.length < 2) { setError(linesError?.message || "This invoice has fewer than two journeys."); return; }
      setNumber(doc.document_number); setJourneys(data as Journey[]);
    }
    void load();
  }, [id]);
  const rest = journeys.filter(j => !selected.includes(j.booking_id));
  const groups = [...journeys.filter(j => selected.includes(j.booking_id)).map(j => [j]), ...(rest.length ? [rest] : [])];
  async function split() {
    if (!id || groups.length < 2 || busy) return;
    const summary = groups.map(group => `£${group.reduce((n, j) => n + Number(j.line_amount), 0).toFixed(2)} (${group.length} journey${group.length === 1 ? "" : "s"})`).join("; ");
    if (!window.confirm(`Supersede ${number} and create ${groups.length} replacement drafts: ${summary}? The old invoice will remain in history and must no longer be paid. You will need to send the new invoices.`)) return;
    setBusy(true); setError("");
    const { data, error } = await getSupabase().rpc("split_billing_invoice", {
      requested_document_id: id, requested_groups: groups.map(group => group.map(j => j.booking_id)),
    });
    if (error) setError(error.message);
    else setReplacements((data || []) as { replacement_id: string; replacement_number: string }[]);
    setBusy(false);
  }
  return <main className="mx-auto max-w-3xl p-5">
    <Link href="/billing" className="text-blue-700 underline">Back to invoices</Link>
    <h1 className="mt-4 text-3xl font-bold">Split invoice {number}</h1>
    <p className="mt-2 text-slate-700">Tick journeys that need their own single invoices. Unticked journeys stay together on one replacement invoice. The total charge stays the same.</p>
    {error && <p role="alert" className="mt-4 rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {replacements.length ? <div className="mt-5 rounded border border-green-500 bg-green-50 p-4"><strong>Replacement drafts created.</strong><p>The old invoice is superseded. Open each new invoice and mark it sent after you deliver it to the customer.</p><ul className="mt-2 list-inside list-disc">{replacements.map(r => <li key={r.replacement_id}><Link className="text-blue-700 underline" href={`/receipt-multi?document_id=${r.replacement_id}&type=invoice`}>{r.replacement_number}</Link></li>)}</ul></div> : null}
    {!replacements.length && journeys.map(j => <label key={j.booking_id} className="mt-3 flex gap-3 rounded border bg-white p-4">
      <input type="checkbox" checked={selected.includes(j.booking_id)} onChange={e => setSelected(current => e.target.checked ? [...current, j.booking_id] : current.filter(x => x !== j.booking_id))} />
      <span><strong>£{Number(j.line_amount).toFixed(2)}</strong> · {j.booking_snapshot?.passenger_name || "Passenger"}<br />{j.booking_snapshot?.pickup_datetime ? new Date(j.booking_snapshot.pickup_datetime).toLocaleString("en-GB") : "Date unavailable"} · {j.booking_snapshot?.pickup_address} to {j.booking_snapshot?.dropoff_address}</span>
    </label>)}
    {!replacements.length && journeys.length > 1 && <div className="mt-5"><p className="text-sm">This will create {groups.length} replacement invoices. No payment has been recorded against the old invoice.</p><button disabled={busy || groups.length < 2} onClick={() => void split()} className="mt-3 rounded bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-50">{busy ? "Creating..." : "Create replacement invoices"}</button></div>}
  </main>;
}

export default function SplitInvoicePage() {
  return <Suspense fallback={<p className="p-5">Loading...</p>}><SplitContent /></Suspense>;
}
