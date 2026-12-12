import { useEffect, useRef, useState } from "react";
import { AuthContext } from "./authContextValue";
import { supabase } from "../lib/supabaseClient";

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const requestId = useRef(0);

  useEffect(() => {
    if (!supabase) return;
    let mounted = true;

    const loadSession = async (nextSession) => {
      const currentRequest = ++requestId.current;
      if (!mounted) return;
      setLoading(true);
      setSession(nextSession);
      setProfile(null);
      if (!nextSession?.user?.id) {
        if (mounted && currentRequest === requestId.current) setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", nextSession.user.id)
          .single();
        if (error) throw error;
        if (mounted && currentRequest === requestId.current) setProfile(data);
      } catch {
        if (mounted && currentRequest === requestId.current) setProfile(null);
      } finally {
        if (mounted && currentRequest === requestId.current) setLoading(false);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      // Run queries outside Supabase's auth-state callback to avoid deadlocks.
      setTimeout(() => { if (mounted) void loadSession(nextSession); }, 0);
    });
    void supabase.auth.getSession().then(({ data, error }) => {
      if (mounted && !error) void loadSession(data.session);
      else if (mounted) setLoading(false);
    }).catch(() => { if (mounted) setLoading(false); });

    return () => { mounted = false; requestId.current += 1; subscription.unsubscribe(); };
  }, []);

  return <AuthContext.Provider value={{ session, profile, loading }}>{children}</AuthContext.Provider>;
}
