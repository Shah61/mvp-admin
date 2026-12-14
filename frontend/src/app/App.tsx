import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AuthProvider, useAuth } from '../lib/auth'
import { StoreProvider } from '../lib/store'
import { FeedbackProvider } from '../ui/kit'
import { Shell } from './Shell'
import { LoginPage } from '../pages/Login'
import { OrdersPage } from '../pages/Orders'
import { MenuPage } from '../pages/Menu'
import { DealsPage } from '../pages/Deals'
import { AddonsPage } from '../pages/Addons'
import { SettingsPage } from '../pages/Settings'

function Routed() {
  const { session } = useAuth()
  if (!session)
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    )
  return (
    <StoreProvider key={session.user.id}>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/orders" replace />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="menu" element={<MenuPage />} />
          <Route path="deals" element={<DealsPage />} />
          <Route path="add-ons" element={<AddonsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/orders" replace />} />
        </Route>
      </Routes>
    </StoreProvider>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <FeedbackProvider>
          <Routed />
        </FeedbackProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
