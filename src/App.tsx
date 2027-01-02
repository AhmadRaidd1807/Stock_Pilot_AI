import ManualStockIn from "./components/ManualStockIn";
import Labels from "./pages/Labels";
import POS from "./pages/POS";
import Receiving from "./pages/Receiving";
import Categories from "./pages/Categories";
import { PushOnboarding } from "./components/PushSettings";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import { ThemeProvider } from "./lib/theme";
import Layout from "./components/Layout";
import Accounts from "./pages/Accounts";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Inventory from "./pages/Inventory";
import Operations from "./pages/Operations";
import Audit from "./pages/Audit";
import Assistant from "./pages/Assistant";
import PurchaseOrders from "./pages/PurchaseOrders";
import Approval from "./pages/Approval";
import Settings from "./pages/Settings";
import Schedule from "./pages/Schedule";
import Reports from "./pages/Reports";
import Notifications from "./pages/Notifications";

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <PushOnboarding />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="stock-in" element={<ManualStockIn standalone />} />
              <Route path="stock-out" element={<Operations key="stock-out" module="stock-movements" direction="out" />} />
              <Route path="label-qr" element={<Labels />} />
              <Route path="kasir" element={<POS />} />
              <Route path="penerimaan" element={<Receiving />} />
              <Route path="kategori" element={<Categories />} />
              <Route path="persediaan" element={<Inventory />} />
              <Route path="supplier" element={<Operations key="suppliers" module="suppliers" />} />
              <Route path="batch" element={<Operations key="batches" module="batches" />} />
              <Route path="pergerakan" element={<Operations key="stock-movements" module="stock-movements" />} />
              <Route path="penjualan" element={<Operations key="sales" module="sales" />} />
              <Route path="asisten" element={<Assistant />} />
              <Route path="pengadaan" element={<PurchaseOrders />} />
              <Route path="persetujuan" element={<Approval />} />
              <Route path="audit" element={<Audit />} />
              <Route path="akun" element={<Accounts />} />
              <Route path="pengaturan" element={<Settings />} />
              <Route path="jadwal" element={<Schedule />} />
              <Route path="notifikasi" element={<Notifications />} />
              <Route path="laporan" element={<Reports />} />
            </Route>
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}