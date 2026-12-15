import { createContext, useContext } from 'react';

export const AuthContext = createContext({ session: null, profile: null, loading: true, profileError: "", refreshProfile: async () => null });
export const useAuth = () => useContext(AuthContext);
