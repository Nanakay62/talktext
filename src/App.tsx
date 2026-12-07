import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { JoinSpeakerPage } from './pages/JoinSpeakerPage';
import { ReaderPage } from './pages/ReaderPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<ReaderPage />} />
      <Route path="/join" element={<JoinSpeakerPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
