// Verify that a recovered password can actually sign in before showing success.
// The recovery auth session must already have been validated in the UI.
export async function updateRecoveredPasswordAndVerify(auth, newPassword) {
  const { data: identity, error: identityError } = await auth.getUser();
  const originalUser = identity?.user;
  if (identityError || !originalUser?.id || !originalUser.email) {
    throw new Error('تعذّر التحقق من الحساب. افتح رابط استرجاع جديد.');
  }

  const { data: updated, error: updateError } = await auth.updateUser({ password: newPassword });
  if (updateError) throw updateError;
  if (updated?.user?.id && updated.user.id !== originalUser.id) {
    throw new Error('تعذّر التحقق من الحساب بعد تغيير كلمة المرور.');
  }

  // A successful update alone does not prove that the account can sign in.
  // Do not falsely report success if Auth rejects the newly saved credentials.
  const verification = await auth.signInWithPassword({
    email: originalUser.email,
    password: newPassword,
  });
  if (verification.error || verification.data?.user?.id !== originalUser.id || !verification.data?.session) {
    const detail = verification.error?.code === 'email_not_confirmed'
      ? 'البريد الإلكتروني للحساب غير مؤكد.'
      : 'تعذّر تسجيل الدخول بها من الخادم.';
    const error = new Error(`تم إرسال كلمة المرور الجديدة للحفظ، لكن التحقق من تسجيل الدخول فشل: ${detail} راجع بريد هذا الحساب قبل إعادة المحاولة.`);
    error.code = 'post_reset_verification_failed';
    throw error;
  }
  return { email: originalUser.email, userId: originalUser.id };
}
