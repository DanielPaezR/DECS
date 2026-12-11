import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { HomeRedirect } from "./components/HomeRedirect";
import { HoursIndexRedirect, HoursLayout } from "./components/HoursLayout";
import { VehicleLayout } from "./components/VehicleLayout";
import { Layout } from "./components/Layout";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { AuthProvider } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { ActivitiesReportPage } from "./pages/ActivitiesReportPage";
import { AgendaPage } from "./pages/AgendaPage";
import { ClientDetailPage } from "./pages/ClientDetailPage";
import { ClientsListPage } from "./pages/ClientsListPage";
import { EmergenciesPage } from "./pages/EmergenciesPage";
import { EvidencesReviewPage } from "./pages/EvidencesReviewPage";
import { FinancialHistoryPage } from "./pages/FinancialHistoryPage";
import { FuelRequestsPage } from "./pages/FuelRequestsPage";
import { HoursAdvancesPage } from "./pages/HoursAdvancesPage";
import { HoursDeductionsPage } from "./pages/HoursDeductionsPage";
import { HoursExportPage } from "./pages/HoursExportPage";
import { HoursTeamPage } from "./pages/HoursTeamPage";
import { HoursTimesheetsPage } from "./pages/HoursTimesheetsPage";
import { InventoryItemHistoryPage } from "./pages/InventoryItemHistoryPage";
import { InventoryProjectsPage } from "./pages/InventoryProjectsPage";
import { InventoryTechniciansPage } from "./pages/InventoryTechniciansPage";
import { InventoryPage } from "./pages/InventoryPage";
import { InvoicesQueuePage } from "./pages/InvoicesQueuePage";
import { LoginPage } from "./pages/LoginPage";
import { MaterialRequestsPage } from "./pages/MaterialRequestsPage";
import { MyEmergenciesPage } from "./pages/MyEmergenciesPage";
import { MyHoursPage } from "./pages/MyHoursPage";
import { VanInventory } from "./components/VanInventory";
import { PayrollPage } from "./pages/PayrollPage";
import { PerformanceReportPage } from "./pages/PerformanceReportPage";
import { PermissionsPage } from "./pages/PermissionsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { ProjectChatPage } from "./pages/ProjectChatPage";
import { ProjectDetailPage } from "./pages/ProjectDetailPage";
import { ProjectPaymentsPage } from "./pages/ProjectPaymentsPage";
import { ProjectsListPage } from "./pages/ProjectsListPage";
import { RequestMaterialsPage } from "./pages/RequestMaterialsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SupervisorDashboardPage } from "./pages/SupervisorDashboardPage";
import { TeamMapPage } from "./pages/TeamMapPage";
import { TodayPage } from "./pages/TodayPage";
import { ToolAssignmentsPage } from "./pages/ToolAssignmentsPage";
import { ToolIncidentsPage } from "./pages/ToolIncidentsPage";
import { UsersManagementPage } from "./pages/UsersManagementPage";
import { VehicleDetailPage } from "./pages/VehicleDetailPage";
import { VehicleFuelPage } from "./pages/VehicleFuelPage";
import { VehicleSendPage } from "./pages/VehicleSendPage";
import { WorkLogPage } from "./pages/WorkLogPage";
import { InventoryMovementsPage } from "./pages/InventoryMovementsPage";
import { VehicleIncidentsPage } from "./pages/VehicleIncidentsPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import { WorkerProfilePage } from "./pages/WorkerProfilePage";

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route element={<Layout />}>
              <Route element={<ProtectedRoute />}>
                <Route path="/" element={<HomeRedirect />} />
                <Route path="/dashboard" element={<SupervisorDashboardPage />} />
                <Route path="/hours" element={<HoursIndexRedirect />} />
                <Route element={<HoursLayout />}>
                  <Route path="/my-hours" element={<MyHoursPage />} />
                  <Route path="/hours/advances" element={<HoursAdvancesPage />} />
                  <Route path="/hours/team" element={<HoursTeamPage />} />
                  <Route path="/hours/timesheets" element={<HoursTimesheetsPage />} />
                  <Route path="/payroll" element={<PayrollPage />} />
                  <Route path="/hours/export" element={<HoursExportPage />} />
                  <Route path="/hours/deductions" element={<HoursDeductionsPage />} />
                </Route>
                <Route path="/my-emergencies" element={<MyEmergenciesPage />} />
                <Route path="/emergencies" element={<EmergenciesPage />} />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="/projects" element={<ProjectsListPage />} />
                <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
                <Route path="/projects/:projectId/chat" element={<ProjectChatPage />} />
                <Route path="/projects/:projectId/payments" element={<ProjectPaymentsPage />} />
                <Route path="/clients" element={<ClientsListPage />} />
                <Route path="/clients/:clientId" element={<ClientDetailPage />} />
                <Route path="/evidences" element={<EvidencesReviewPage />} />
                <Route path="/invoices" element={<InvoicesQueuePage />} />
                <Route path="/reports/performance" element={<PerformanceReportPage />} />
                <Route path="/reports/activities" element={<ActivitiesReportPage />} />
                <Route path="/work-log" element={<WorkLogPage />} />
                <Route path="/users" element={<UsersManagementPage />} />
                <Route path="/users/:userId" element={<WorkerProfilePage />} />
                <Route path="/financial-history" element={<FinancialHistoryPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/team-map" element={<TeamMapPage />} />
                <Route path="/hoy" element={<TodayPage />} />
                <Route path="/agenda" element={<AgendaPage />} />
                <Route path="/inventory" element={<InventoryPage />} />
                <Route path="/inventory/technicians" element={<InventoryTechniciansPage />} />
                <Route path="/inventory/technicians/:userId" element={<InventoryTechniciansPage />} />
                <Route path="/inventory/projects" element={<InventoryProjectsPage />} />
                <Route path="/inventory/projects/:projectId" element={<InventoryProjectsPage />} />
                <Route path="/inventory/movements" element={<InventoryMovementsPage />} />
                <Route path="/inventory/:itemId/history" element={<InventoryItemHistoryPage />} />
                <Route path="/material-requests" element={<MaterialRequestsPage />} />
                <Route path="/fuel-requests" element={<FuelRequestsPage />} />
                <Route path="/tool-assignments" element={<ToolAssignmentsPage />} />
                <Route path="/tool-incidents" element={<ToolIncidentsPage />} />
                <Route path="/my-tools" element={<Navigate to="/my-vehicle/materials" replace />} />
                <Route path="/my-vehicle" element={<VehicleLayout />}>
                  <Route path="materials" element={<VanInventory />} />
                  <Route path="fuel" element={<VehicleFuelPage />} />
                  <Route path="send" element={<VehicleSendPage />} />
                </Route>
                <Route path="/request-materials" element={<RequestMaterialsPage />} />
                <Route path="/permissions" element={<PermissionsPage />} />
                <Route path="/vehicles" element={<VehiclesPage />} />
                <Route path="/vehicles/:vehicleId" element={<VehicleDetailPage />} />
                <Route path="/vehicle-incidents" element={<VehicleIncidentsPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
