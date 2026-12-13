import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import axios from 'axios';

const API_BASE = 'http://localhost:8000/api/auth';

const USER_STORAGE_KEYS = [
  'mm_token',
  'mm_user',
  'mm_repo_url',
  'mm_project_id',
  'mm_project_name',
  'mm_job_id',
  'mm_github_token',
];

export function clearUserStorage() {
  USER_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const stored = localStorage.getItem('mm_user');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState(() => localStorage.getItem('mm_token') || null);

  const persist = useCallback((tokenVal, userVal) => {
    // Always clear previous user's project/repo selections before persisting new session
    clearUserStorage();
    setToken(tokenVal);
    setUser(userVal);
    localStorage.setItem('mm_token', tokenVal);
    localStorage.setItem('mm_user', JSON.stringify(userVal));
    axios.defaults.headers.common['Authorization'] = `Bearer ${tokenVal}`;
  }, []);

  const updateUser = useCallback((userVal) => {
    setUser(userVal);
    localStorage.setItem('mm_user', JSON.stringify(userVal));
  }, []);

  const register = useCallback(async (username, email, password) => {
    const res = await axios.post(`${API_BASE}/register`, { username, email, password });
    persist(res.data.access_token, res.data.user);
    return res.data;
  }, [persist]);

  const login = useCallback(async (email, password) => {
    const res = await axios.post(`${API_BASE}/login`, { email, password });
    persist(res.data.access_token, res.data.user);
    return res.data;
  }, [persist]);

  const logout = useCallback(async () => {
    const currentToken = localStorage.getItem('mm_token');
    if (currentToken) {
      try {
        await axios.post(
          `${API_BASE}/logout`,
          {},
          { headers: { Authorization: `Bearer ${currentToken}` } }
        );
      } catch {
        // Ignore network errors during logout cleanup
      }
    }
    setToken(null);
    setUser(null);
    clearUserStorage();
    delete axios.defaults.headers.common['Authorization'];
  }, []);

  // Keep axios default auth header synchronized
  useEffect(() => {
    if (token) {
      axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    } else {
      delete axios.defaults.headers.common['Authorization'];
    }
  }, [token]);

  // Auto-logout on 401 unauthorized (expired or revoked session)
  useEffect(() => {
    const interceptorId = axios.interceptors.response.use(
      (res) => res,
      (err) => {
        if (err.response?.status === 401 && !err.config?.url?.includes('/api/auth/login') && !err.config?.url?.includes('/api/auth/register')) {
          setToken(null);
          setUser(null);
          clearUserStorage();
          delete axios.defaults.headers.common['Authorization'];
        }
        return Promise.reject(err);
      }
    );
    return () => axios.interceptors.response.eject(interceptorId);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        logout,
        register,
        updateUser,
        persistSession: persist,
        isAuthenticated: !!token,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
