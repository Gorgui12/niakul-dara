import { Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell.js";
import { Auth } from "./pages/Auth.js";
import { Dashboard } from "./pages/Dashboard.js";
import { Products } from "./pages/Products.js";
import { ProductForm } from "./pages/ProductForm.js";
import { Import } from "./pages/Import.js";
import { JvcImport } from "./pages/JvcImport.js";
import { Stock } from "./pages/Stock.js";
import { Orders } from "./pages/Orders.js";
import { OrderDetail } from "./pages/OrderDetail.js";
import { Finance, Transactions } from "./pages/Finance.js";
import { Analytics } from "./pages/Analytics.js";
import { Claims } from "./pages/Claims.js";
import { SupportTicket } from "./pages/SupportTicket.js";
import { Profile } from "./pages/Profile.js";
import { Soon } from "./pages/Soon.js";

export function App() {
  return (
    <Routes>
      <Route path="connexion" element={<Auth />} />
      <Route element={<Shell />}>
        <Route index element={<Dashboard />} />
        <Route path="analyses" element={<Analytics />} />
        <Route path="produits" element={<Products />} />
        <Route path="produits/nouveau" element={<ProductForm />} />
        <Route path="produits/import" element={<Import />} />
        <Route path="produits/import-jumia" element={<JvcImport />} />
        <Route path="produits/:id" element={<ProductForm />} />
        <Route path="stock" element={<Stock />} />
        <Route path="commandes" element={<Orders />} />
        <Route path="commandes/:id" element={<OrderDetail />} />
        <Route path="reclamations" element={<Claims />} />
        <Route path="reclamations/:id" element={<SupportTicket />} />
        <Route path="finances" element={<Finance />} />
        <Route path="finances/transactions" element={<Transactions />} />
        <Route path="profil" element={<Profile />} />
        <Route path="bientot" element={<Soon />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
