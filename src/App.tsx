import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth";
import Layout, { NAV } from "./components/Layout";
import Accounts from "./pages/Accounts";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Inventory from "./pages/Inventory";
import Operations from "./pages/Operations";
import Audit from "./pages/Audit";
import Assistant from "./pages/Assistant";
import Approval from "./pages/Approval";
import Settings from "./pages/Settings";
import Placeholder from "./pages/Placeholder";
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="persediaan" element={<Inventory />} />
            <Route path="supplier" element={<Operations key="suppliers" module="suppliers" />} />
            <Route path="batch" element={<Operations key="batches" module="batches" />} />
            <Route path="pergerakan" element={<Operations key="stock-movements" module="stock-movements" />} />
            <Route path="penjualan" element={<Operations key="sales" module="sales" />} />
            <Route path="asisten" element={<Assistant />} />
            <Route path="persetujuan" element={<Approval />} />
            <Route path="audit" element={<Audit />} />
            <Route path="akun" element={<Accounts />} />
            <Route path="pengaturan" element={<Settings />} />
            {NAV.filter((n) => !n.ready).map((n) => <Route key={n.to} path={n.to} element={<Placeholder title={n.label} />} />)}
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
