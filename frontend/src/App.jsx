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
import SurveyDatasetDetail from './pages/SurveyDatasetDetail'
import SurveyWorkspace from './pages/SurveyWorkspace'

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
          {/* Same shape as the studio: one canonical surface with the campaign
              in the query string, plus a deep-linkable dataset of its own. */}
          <Route path="/surveys" element={<SurveyWorkspace />} />
          <Route path="/surveys/datasets/:datasetId" element={<SurveyDatasetDetail />} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
