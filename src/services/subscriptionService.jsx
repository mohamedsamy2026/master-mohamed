import { normalizePaymentSenderPhone, isPaymentSenderPhone } from "../utils/paymentSenderPhone";
import { readComplete } from "../lib/completeRead";
import { readPaymentRequest } from "../utils/paymentRequests";
import { getCachedQuery, invalidateQueryPrefixes } from "../lib/queryCache";
import {isBackendConfigured,requireSupabase,unwrap} from "../lib/supabaseClient";
import {camelize} from "../mappers/case";
import subscriptionRequests from "../data/subscriptionRequests";

import { v4 as uuidv4 } from "uuid";

import { createEnrollment } from "./enrollmentService";

import { grantLessonAccess } from "./lessonAccessService";

// مدة كل خطة بالأشهر (عدّلها لو مدة الترم مختلفة)
const PLAN_DURATION_MONTHS = {
  monthly: 1,
  term: 4,
};

function addMonths(date, months) {
  const result = new Date(date);

  result.setMonth(result.getMonth() + months);

  return result;
}

function generateReferenceNumber() {
  const uniquePart = uuidv4().slice(0, 8).toUpperCase();

  return `MK-${uniquePart}`;
}

export async function getSubscriptionRequestsByStudentId(studentId) {
  if (!studentId) return [];
  return getCachedQuery(`student:subscription-requests:${studentId}`, async () => {
    if(isBackendConfigured){return (await unwrap(requireSupabase().from("subscription_requests").select("*").eq("student_id",studentId))).map(mapSub);}
    return subscriptionRequests.filter((request) => String(request.studentId) === String(studentId));
  }, 5_000);
}

export async function getPendingSubscriptionRequest({
  studentId,
  courseId,
  accessType = "course",
  lessonId,
}) {
  if (isBackendConfigured) return readPaymentRequest(requireSupabase(), { studentId, courseId });
  return (
    subscriptionRequests.find((request) => {
      const sameStudent = String(request.studentId) === String(studentId);

      const sameCourse = String(request.courseId) === String(courseId);

      const sameType = request.accessType === accessType;

      if (!sameStudent || !sameCourse || !sameType) {
        return false;
      }

      if (accessType === "lesson") {
        return String(request.lessonId) === String(lessonId) && request.status === "pending";
      }

      return request.status === "pending";
    }) ?? null
  );
}

async function __createSubscriptionRequest({

  studentId,
  courseId,
  accessType = "course",
  planId = null,
  lessonId = null,
  amount,
  transactionId,
  senderPhone,
  paymentMethodId,
}) {
  const normalizedSenderPhone = normalizePaymentSenderPhone(senderPhone);
  if (!isPaymentSenderPhone(normalizedSenderPhone)) throw new Error("أدخل رقم موبايل مصري صحيح مكون من 11 رقمًا.");
  const normalizedTransactionId = String(transactionId ?? "").trim();

  if (!normalizedTransactionId) {
    throw new Error("رقم عملية التحويل مطلوب.");
  }

  if (accessType === "course" && !planId) {
    throw new Error("نوع اشتراك الكورس مطلوب.");
  }

  if (isBackendConfigured) {
    if (accessType !== "course") throw Error("الاشتراك بالحصة ملغي، اطلب إذن المدرس");
    const { data: id, error } = await requireSupabase().rpc("create_subscription_request_with_sender_phone", {
      p_course_id: courseId,
      p_plan_key: planId,
      p_transaction_id: normalizedTransactionId,
      p_payment_method_id: paymentMethodId,
      p_sender_phone:normalizedSenderPhone,
    }).abortSignal(AbortSignal.timeout(20_000));
    if (error) throw error;
    return { id };
  }

  if (accessType === "lesson" && !lessonId) {
    throw new Error("الحصة المطلوبة غير محددة.");
  }

  const existingPendingRequest = await getPendingSubscriptionRequest({
    studentId,
    courseId,
    accessType,
    lessonId,
  });

  if (existingPendingRequest) {
    return existingPendingRequest;
  }

  const newRequest = {
    id: `subscription-request-${uuidv4()}`,
    referenceNumber: generateReferenceNumber(),

    studentId,
    courseId,

    accessType,

    planId: accessType === "course" ? planId : null,

    lessonId: accessType === "lesson" ? lessonId : null,

    amount,

    transactionId: normalizedTransactionId,
    senderPhone: normalizedSenderPhone,

    paymentMethodId,

    status: "pending",

    createdAt: new Date().toISOString(),
  };

  subscriptionRequests.push(newRequest);

  return newRequest;
}

export async function getSubscriptionRequests() {
  if (isBackendConfigured) {
    const rows = await readComplete(count => requireSupabase().from("subscription_requests")
      .select("*", count ? { count: "exact" } : {}).order("created_at", { ascending: false }).order("id"));
    return rows.map(mapSub);
  }

  return [...subscriptionRequests];
}

export async function getSubscriptionRequestById(requestId) {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").select("*").eq("id",requestId).maybeSingle());return r?mapSub(r):null;}

  return subscriptionRequests.find((request) => String(request.id) === String(requestId)) ?? null;
}

async function __approveSubscriptionRequest(requestId) {
  if(isBackendConfigured){await unwrap(requireSupabase().rpc("approve_subscription_request",{p_request_id:requestId}));return getSubscriptionRequestById(requestId);}

  const request = await getSubscriptionRequestById(requestId);

  if (!request) {
    throw new Error("الطلب غير موجود.");
  }

  if (request.status !== "pending") {
    throw new Error("تمت مراجعة هذا الطلب من قبل.");
  }

  if (request.accessType === "lesson") {
    await grantLessonAccess({
      studentId: request.studentId,
      courseId: request.courseId,
      lessonId: request.lessonId,
    });
  } else {
    const startsAt = new Date();

    const endsAt = addMonths(startsAt, PLAN_DURATION_MONTHS[request.planId] ?? 1);

    await createEnrollment({
      studentId: request.studentId,
      courseId: request.courseId,
      planId: request.planId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      sourceRequestId: request.id,
    });
  }

  request.status = "approved";
  request.reviewedAt = new Date().toISOString();

  return request;
}

async function __rejectSubscriptionRequest(requestId) {
  if(isBackendConfigured){await unwrap(requireSupabase().rpc("reject_subscription_request",{p_request_id:requestId}));return getSubscriptionRequestById(requestId);}

  const request = await getSubscriptionRequestById(requestId);

  if (!request) {
    throw new Error("الطلب غير موجود.");
  }

  if (request.status !== "pending") {
    throw new Error("تمت مراجعة هذا الطلب من قبل.");
  }

  request.status = "rejected";
  request.reviewedAt = new Date().toISOString();

  return request;
}

async function __deleteSubscriptionRequestsByStudentId(studentId) {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("subscription_requests").delete().eq("student_id",studentId).select("id"))).length;}

  let deletedCount = 0;
  for (let index = subscriptionRequests.length - 1; index >= 0; index -= 1) {
    if (String(subscriptionRequests[index].studentId) === String(studentId)) {
      subscriptionRequests.splice(index, 1);
      deletedCount += 1;
    }
  }
  return deletedCount;
}

async function __deleteSubscriptionRequest(requestId) {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").delete().eq("id",requestId).select("id"));return r.length>0;}

  const index = subscriptionRequests.findIndex(
    (request) => String(request.id) === String(requestId),
  );

  if (index === -1) return false;

  subscriptionRequests.splice(index, 1);

  return true;
}

async function __deleteAllSubscriptionRequests() {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").delete().not("id","is",null).select("id"));return r.length;}

  const count = subscriptionRequests.length;

  subscriptionRequests.splice(0, subscriptionRequests.length);

  return count;
}

async function __deleteSubscriptionRequestsByCourseId(courseId) {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").delete().eq("course_id",courseId).select("id"));return r.length;}

  let count = 0;

  for (let index = subscriptionRequests.length - 1; index >= 0; index -= 1) {
    if (String(subscriptionRequests[index].courseId) === String(courseId)) {
      subscriptionRequests.splice(index, 1);
      count += 1;
    }
  }

  return count;
}


// Approval/termination can change enrollment, never keep a stale entitlement UI.
export async function createSubscriptionRequest(...args) {
  try {
    return await __createSubscriptionRequest(...args);
  } finally {
    // The server may have committed even if its response was lost.
    invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  }
}
export async function approveSubscriptionRequest(...args) {
  const result = await __approveSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}
export async function rejectSubscriptionRequest(...args) {
  const result = await __rejectSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}
export async function deleteSubscriptionRequestsByStudentId(...args) {
  const result = await __deleteSubscriptionRequestsByStudentId(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}
export async function deleteSubscriptionRequest(...args) {
  const result = await __deleteSubscriptionRequest(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}
export async function deleteAllSubscriptionRequests(...args) {
  const result = await __deleteAllSubscriptionRequests(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}
export async function deleteSubscriptionRequestsByCourseId(...args) {
  const result = await __deleteSubscriptionRequestsByCourseId(...args);
  invalidateQueryPrefixes(["student:subscription-requests:", "student:enrollments:", "master:dashboard:"]);
  return result;
}

function mapSub(r){return {...camelize(r),planId:r.plan_key,accessType:"course"};}
