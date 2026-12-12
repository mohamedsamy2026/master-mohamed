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
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("subscription_requests").select("*").eq("student_id",studentId))).map(mapSub);}

  return subscriptionRequests.filter((request) => String(request.studentId) === String(studentId));
}

export async function getPendingSubscriptionRequest({

  studentId,
  courseId,
  planId,
  accessType = "course",
  lessonId,
}) {
  if(isBackendConfigured){const rows=await unwrap(requireSupabase().from("subscription_requests").select("*").eq("student_id",studentId).eq("course_id",courseId).eq("plan_key",planId||"monthly").eq("status","pending").limit(1));return rows[0]?mapSub(rows[0]):null;}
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

      return String(request.planId) === String(planId) && request.status === "pending";
    }) ?? null
  );
}

export async function createSubscriptionRequest({

  studentId,
  courseId,
  accessType = "course",
  planId = null,
  lessonId = null,
  amount,
  transactionId,
  paymentMethodId,
}) {
  if(isBackendConfigured){if(accessType!=="course")throw Error("الاشتراك بالحصة ملغي، اطلب إذن المدرس");const id=await unwrap(requireSupabase().rpc("create_subscription_request",{p_course_id:courseId,p_plan_key:planId,p_transaction_id:transactionId,p_payment_method_id:paymentMethodId}));return getSubscriptionRequestById(id);}
  const normalizedTransactionId = String(transactionId ?? "").trim();

  if (!normalizedTransactionId) {
    throw new Error("رقم عملية التحويل مطلوب.");
  }

  if (accessType === "course" && !planId) {
    throw new Error("نوع اشتراك الكورس مطلوب.");
  }

  if (accessType === "lesson" && !lessonId) {
    throw new Error("الحصة المطلوبة غير محددة.");
  }

  const existingPendingRequest = await getPendingSubscriptionRequest({
    studentId,
    courseId,
    accessType,
    planId,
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

    paymentMethodId,

    status: "pending",

    createdAt: new Date().toISOString(),
  };

  subscriptionRequests.push(newRequest);

  return newRequest;
}

export async function getSubscriptionRequests() {
  if(isBackendConfigured){return (await unwrap(requireSupabase().from("subscription_requests").select("*").order("created_at",{ascending:false}))).map(mapSub);}

  return [...subscriptionRequests];
}

export async function getSubscriptionRequestById(requestId) {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").select("*").eq("id",requestId).maybeSingle());return r?mapSub(r):null;}

  return subscriptionRequests.find((request) => String(request.id) === String(requestId)) ?? null;
}

export async function approveSubscriptionRequest(requestId) {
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

export async function rejectSubscriptionRequest(requestId) {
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

export async function deleteSubscriptionRequestsByStudentId(studentId) {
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

export async function deleteSubscriptionRequest(requestId) {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").delete().eq("id",requestId).select("id"));return r.length>0;}

  const index = subscriptionRequests.findIndex(
    (request) => String(request.id) === String(requestId),
  );

  if (index === -1) return false;

  subscriptionRequests.splice(index, 1);

  return true;
}

export async function deleteAllSubscriptionRequests() {
  if(isBackendConfigured){const r=await unwrap(requireSupabase().from("subscription_requests").delete().not("id","is",null).select("id"));return r.length;}

  const count = subscriptionRequests.length;

  subscriptionRequests.splice(0, subscriptionRequests.length);

  return count;
}

export async function deleteSubscriptionRequestsByCourseId(courseId) {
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

function mapSub(r){return {...camelize(r),planId:r.plan_key,accessType:"course"};}