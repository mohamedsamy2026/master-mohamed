import { useRef, useState } from "react";
import { requireSupabase } from "../lib/supabaseClient";
import { checkPayment, readPaymentRequest, submitPayment } from "../utils/paymentRequests";

// The page is keyed by account and product. A retry keeps the same transfer
// number in memory and can never silently issue a second write.
export default function usePaymentSubmission(target) {
  const [result, setResult] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const busy = useRef(false);
  const transfer = useRef("");

  const read = (id) => readPaymentRequest(requireSupabase(), {
    ...target, id, transactionId: transfer.current,
  });

  async function submit(create, transactionId) {
    if (busy.current || (result && result.state !== "missing")) return;
    if (result && transactionId !== transfer.current) return;
    busy.current = true;
    transfer.current = transactionId;
    setIsSubmitting(true);
    try {
      const outcome = await submitPayment({
        create, read,
        onSaved: (receipt) => setResult({ state: "saved", receipt }),
      });
      setResult(outcome);
      if (outcome.receipt) transfer.current = "";
      return outcome.receipt;
    } catch (error) {
      setResult(null);
      throw error;
    } finally {
      busy.current = false;
      setIsSubmitting(false);
    }
  }

  async function verify() {
    if (busy.current || !result) return;
    busy.current = true;
    setIsSubmitting(true);
    try {
      const outcome = await checkPayment(read, result.receipt);
      setResult(outcome);
      if (outcome.receipt) transfer.current = "";
    } finally {
      busy.current = false;
      setIsSubmitting(false);
    }
  }

  const showStatus = result && (!result.receipt?.referenceNumber || result.receipt.status !== "pending");
  return { result, showStatus, isSubmitting, submit, verify };
}
