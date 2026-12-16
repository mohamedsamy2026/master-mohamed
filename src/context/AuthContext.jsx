import { clearQueryCache } from "../lib/queryCache";
import { clearStudentDrafts } from "../utils/examAttempt";
import { clearChatImageCache } from "../lib/chatImageCache";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthContext } from "./authContextValue";
import { supabase } from "../lib/supabaseClient";
import { clearProfileCache, loadProfileCached } from "../lib/profileCache";

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [profileError, setProfileError] = useState("");
  const requestId = useRef(0);
  const mounted = useRef(false);
  const lastUserId = useRef(undefined);
  const lastStatus = useRef("idle");
  const lastProfileRead = useRef(0);
  const sessionRef = useRef(null);
  const profileRequest = useRef(null);

  const loadSession = useCallback(async (nextSession, force = false, silent = false) => {
    if (!mounted.current || !supabase) return null;
    const userId = nextSession?.user?.id ?? null;
    sessionRef.current = nextSession;
    setSession(nextSession);

    // SIGNED_IN can be emitted several times for the same user. Only an
    // explicit retry or USER_UPDATED should reload a successfully loaded user.
    if (!force && lastUserId.current === userId &&
        (lastStatus.current === "loading" || lastStatus.current === "success")) {
      return null;
    }
    // Cache is memory-only and must never cross an account boundary.
    if (lastUserId.current !== userId) {
      profileRequest.current?.abort();
      profileRequest.current = null;
      clearStudentDrafts(lastUserId.current);
      clearQueryCache();
      clearChatImageCache();
      clearProfileCache();
      setProfile(null);
    }
    lastUserId.current = userId;
    const currentRequest = ++requestId.current;
    setProfileError("");

    if (!userId) {
      clearProfileCache();
      lastStatus.current = "success";
      setProfile(null);
      setLoading(false);
      return null;
    }

    lastStatus.current = "loading";
    if (!silent) setLoading(true);
    try {
      const nextProfile = await loadProfileCached(
        userId,
        async () => {
          if (currentRequest !== requestId.current && lastUserId.current !== userId) return null;
          const request = new AbortController();
          profileRequest.current = request;
          const { data, error } = await supabase
            .from("profiles").select("*").eq("id", userId).abortSignal(request.signal).single();
          if (error) throw error;
          return data;
        },
        { force },
      );
      if (mounted.current && currentRequest === requestId.current) {
        setProfile(nextProfile && { ...nextProfile,
          isSuspended: nextProfile.role === 'student' && Date.parse(nextProfile.suspended_until ?? '') > Date.now(),
        });
        lastStatus.current = "success";
        lastProfileRead.current = Date.now();
      }
      return nextProfile;
    } catch {
      if (mounted.current && currentRequest === requestId.current) {
        if (silent) { lastStatus.current = "success"; return null; }
        // A failed request is not a sign-out. Keep the session and expose Retry.
        setProfile(null);
        setProfileError("تعذّر تحميل صلاحيات الحساب. تحقق من الاتصال ثم حاول مجددًا.");
        lastStatus.current = "error";
      }
      return null;
    } finally {
      if (mounted.current && currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!supabase) return null;
    const version = requestId.current;
    const { data, error } = await supabase.auth.getSession();
    if (requestId.current !== version) return null;
    if (error) {
      setProfileError("تعذّر التحقق من الجلسة. حاول مجددًا.");
      return null;
    }
    return loadSession(data.session, true);
  }, [loadSession]);

  useEffect(() => {
    if (!supabase) return undefined;
    mounted.current = true;
    let active = true;
    // StrictMode may mount, clean up and mount again in development.
    // Do not let the first subscription's pending callbacks run in the second.
    lastUserId.current = undefined;
    lastStatus.current = "idle";

    // Supabase v2 emits INITIAL_SESSION; no separate getSession on mount.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === "PASSWORD_RECOVERY") {
        sessionStorage.setItem('alghazi:recovery-time', String(Date.now()));
        if (nextSession?.user?.id) sessionStorage.setItem('alghazi:recovery-user', nextSession.user.id);
      }
      // Queries inside this callback can deadlock Supabase's auth lock.
      setTimeout(() => {
        if (active && mounted.current) void loadSession(nextSession, event === "USER_UPDATED");
      }, 0);
    });
    function recheckOnFocus() {
      if (document.visibilityState === 'visible' && sessionRef.current && lastStatus.current === 'success'
        && Date.now() - lastProfileRead.current >= 60_000) void loadSession(sessionRef.current, true, true);
    }
    window.addEventListener('focus', recheckOnFocus);

    return () => {
      active = false;
      mounted.current = false;
      lastUserId.current = undefined;
      lastStatus.current = "idle";
      requestId.current += 1;
      profileRequest.current?.abort();
      window.removeEventListener('focus', recheckOnFocus);
      subscription.unsubscribe();
    };
  }, [loadSession]);

  return (
    <AuthContext.Provider value={{ session, profile: profile?.id === session?.user?.id ? profile : null, loading, profileError, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}
