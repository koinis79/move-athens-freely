import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { CartProvider } from "@/context/CartContext";
import { AuthProvider } from "@/context/AuthContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import AdminRoute from "@/components/admin/AdminRoute";
import AdminLayout from "@/components/admin/AdminLayout";
import Layout from "./components/Layout";
import ScrollToTop from "./components/ScrollToTop";
import FunnelTracker from "./components/FunnelTracker";
import LanguageSync from "./components/LanguageSync";
import Index from "./pages/Index";
import Equipment from "./pages/Equipment";
import EquipmentDetail from "./pages/EquipmentDetail";
import EquipmentCategory from "./pages/EquipmentCategory";
import HowItWorks from "./pages/HowItWorks";
import AccessibleAthens from "./pages/AccessibleAthens";
import AccessibleAthensGuide from "./pages/AccessibleAthensGuide";
import About from "./pages/About";
import Contact from "./pages/Contact";
import FAQ from "./pages/FAQ";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import BookingConfirmation from "./pages/BookingConfirmation";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import Dashboard from "./pages/Dashboard";
import Admin from "./pages/Admin";
import AdminInventoryPage from "./pages/admin/AdminInventoryPage";
import AdminCalendarPage from "./pages/admin/AdminCalendarPage";
import AdminCustomersPage from "./pages/admin/AdminCustomersPage";
import AdminAnalyticsPage from "./pages/admin/AdminAnalyticsPage";
import BookingsNew from "./pages/admin/BookingsNew";
import AdminChatsPage from "./pages/admin/AdminChatsPage";
import AdminFunnelPage from "./pages/admin/AdminFunnelPage";
import Blog from "./pages/Blog";
import BlogPost from "./pages/BlogPost";
import Partners from "./pages/Partners";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import TermsOfService from "./pages/TermsOfService";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <CartProvider>
        <TooltipProvider>
          <BrowserRouter>
            <LanguageSync />
            <ScrollToTop />
            <FunnelTracker />
            {/* Vercel Web Analytics: cookieless, no personal identifiers, so it runs
                for every visitor without waiting for consent. GA4 stays
                consent-gated in CookieConsent. Admin pages are not counted. */}
            <Analytics
              beforeSend={(event) =>
                new URL(event.url).pathname.startsWith("/admin") ? null : event
              }
            />
            <Toaster />
            <Sonner />
            <Routes>
              {/* Public site */}
              <Route element={<Layout />}>
                <Route path="/" element={<Index />} />
                <Route path="/equipment" element={<Equipment />} />
                <Route path="/equipment/:categorySlug" element={<EquipmentCategory />} />
                <Route path="/equipment/:categorySlug/:slug" element={<EquipmentDetail />} />
                <Route path="/how-it-works" element={<HowItWorks />} />
                <Route path="/accessible-athens" element={<AccessibleAthens />} />
                <Route path="/accessible-athens/:slug" element={<AccessibleAthensGuide />} />
                <Route path="/about" element={<About />} />
                <Route path="/contact" element={<Contact />} />
                <Route path="/partners" element={<Partners />} />
                <Route path="/faq" element={<FAQ />} />
                <Route path="/cart" element={<Cart />} />
                <Route path="/checkout" element={<Checkout />} />
                <Route path="/booking/confirmation/:id" element={<BookingConfirmation />} />
                <Route path="/login" element={<Login />} />
                <Route path="/signup" element={<Signup />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
                <Route path="/blog" element={<Blog />} />
                <Route path="/blog/:slug" element={<BlogPost />} />
                <Route path="/privacy-policy" element={<PrivacyPolicy />} />
                <Route path="/terms-of-service" element={<TermsOfService />} />
              </Route>

              {/* Admin panel — separate layout, no header/footer */}
              <Route element={<AdminRoute><AdminLayout /></AdminRoute>}>
                <Route path="/admin" element={<Admin />} />
                <Route path="/admin/bookings" element={<BookingsNew />} />
              <Route path="/admin/bookings-new" element={<Navigate to="/admin/bookings" replace />} />
                <Route path="/admin/inventory" element={<AdminInventoryPage />} />
                <Route path="/admin/calendar" element={<AdminCalendarPage />} />
                <Route path="/admin/customers" element={<AdminCustomersPage />} />
                <Route path="/admin/analytics" element={<AdminAnalyticsPage />} />
                <Route path="/admin/chats" element={<AdminChatsPage />} />
                <Route path="/admin/funnel" element={<AdminFunnelPage />} />
              </Route>

              <Route path="*" element={<NotFound />} />
            </Routes>
          </BrowserRouter>
        </TooltipProvider>
      </CartProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
