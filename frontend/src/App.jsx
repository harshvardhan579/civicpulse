import { BrowserRouter, Route, Routes } from 'react-router-dom'

import AppShell from './components/AppShell'
import ActivityPage from './pages/ActivityPage'
import CampaignDetail from './pages/CampaignDetail'
import CampaignForm from './pages/CampaignForm'
import CampaignsList from './pages/CampaignsList'
import NotFound from './pages/NotFound'
import Overview from './pages/Overview'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<Overview />} />
          <Route path="/campaigns" element={<CampaignsList />} />
          <Route path="/campaigns/new" element={<CampaignForm />} />
          <Route path="/campaigns/:campaignId" element={<CampaignDetail />} />
          <Route path="/campaigns/:campaignId/edit" element={<CampaignForm />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
