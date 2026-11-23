"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase/client";

// Older single-journey links use the same stored document as grouped invoices.
export default function SingleJourneyDocument() {
  const id = useParams()?.id as string;
  const router = useRouter();
  const [error, setError] = useState("");
  useEffect(() => {
    async function open() {
      if (!id) return;
      const { data, error } = await getSupabase().from("bookings")
        .select("id,payment_status").eq("id", id).single();
      if (error || !data) { setError(error?.message || "Journey not found."); return; }
      const type = String(data.payment_status).toLowerCase() === "paid" ? "receipt" : "invoice";
      router.replace(`/receipt-multi?ids=${encodeURIComponent(id)}&type=${type}`);
    }
    void open();
  }, [id, router]);
  return <main className="p-6"><Link href="/dashboard" className="text-blue-700 underline">Back to dashboard</Link><p className="mt-4">{error || "Opening saved document..."}</p></main>;
}
