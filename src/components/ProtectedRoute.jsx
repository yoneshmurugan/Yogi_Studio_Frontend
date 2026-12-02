import React from 'react';
import { Navigate } from 'react-router-dom';
import { ADMIN_AUTH_KEY, ADMIN_TOKEN_KEY } from '../lib/api';

export default function ProtectedRoute({ children }) {
  const isAdminAuthed =
    localStorage.getItem(ADMIN_AUTH_KEY) === 'true' &&
    !!localStorage.getItem(ADMIN_TOKEN_KEY);

  if (!isAdminAuthed) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
