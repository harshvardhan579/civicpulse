import { BrowserRouter, Route, Routes } from 'react-router-dom'

import AppShell from './components/AppShell'
import ActivityPage from './pages/ActivityPage'
import CampaignDetail from './pages/CampaignDetail'
import CampaignForm from './pages/CampaignForm'
import CampaignsList from './pages/CampaignsList'
import MessageRunDetail from './pages/MessageRunDetail'
import MessageStudio from './pages/MessageStudio'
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
          {/* One canonical Message Studio surface. A campaign links into it
              with ?campaign=<id> rather than embedding a second copy. */}
          <Route path="/messages" element={<MessageStudio />} />
          <Route path="/messages/runs/:runId" element={<MessageRunDetail />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
