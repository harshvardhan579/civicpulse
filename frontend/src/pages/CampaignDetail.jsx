import { useState } from 'react'
import { ArrowLeft, ClipboardList, Lock, Pencil, Plus, Sparkles, Trash2, Users } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import Chip from '../components/Chip'
import ConfirmDialog from '../components/ConfirmDialog'
import EmptyState from '../components/EmptyState'
import ErrorState from '../components/ErrorState'
import LoadingState from '../components/LoadingState'
import SegmentCard from '../components/SegmentCard'
import SegmentFormDialog from '../components/SegmentFormDialog'
import StatusBadge from '../components/StatusBadge'
import SyntheticBadge from '../components/SyntheticBadge'
import { api } from '../lib/api'
import { formatDateTime } from '../lib/format'
import {
  SHOWCASE_READONLY_EXPLANATION,
  SHOWCASE_READONLY_TITLE,
  isReadOnly,
} from '../lib/protection'
import { useApiResource } from '../lib/useApiResource'

function DetailField({ label, children }) {
  return (
    <div>
      <h3 className="text-xs font-medium tracking-wider text-ink-muted uppercase">{label}</h3>
      <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-line text-ink-soft">
        {children}
      </p>
    </div>
  )
}

function DetailListField({ label, items }) {
  if (!items?.length) return null
  return (
    <div>
      <h3 className="text-xs font-medium tracking-wider text-ink-muted uppercase">{label}</h3>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((item) => (
          <li key={item} className="flex gap-2 text-sm leading-relaxed text-ink-soft">
            <span className="mt-2 size-1 shrink-0 rounded-full bg-line-strong" aria-hidden="true" />
            <span className="break-words">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Campaign detail: the full brief, plus audience-segment management
 * (create/edit/delete) and campaign-level edit/delete. `segmentDialog` is
 * `null` (closed), `'create'`, or the `AudienceSegmentResponse` being
 * edited; `deleteTarget` is `null`, `'campaign'`, or the segment pending
 * removal. Both dialogs are only mounted while active, so every open starts
 * from a clean draft/error state instead of one left over from a previous
 * target.
 */
export default function CampaignDetail() {
  const { campaignId } = useParams()
  const navigate = useNavigate()
  const {
    data: campaign,
    status,
    error,
    refresh,
  } = useApiResource(`campaign:${campaignId}`, (signal) => api.getCampaign(campaignId, { signal }))

  const [segmentDialog, setSegmentDialog] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)

  async function handleCreateSegment(payload) {
    await api.createSegment(campaignId, payload)
    setSegmentDialog(null)
    refresh()
  }

  async function handleUpdateSegment(segmentId, payload) {
    await api.updateSegment(campaignId, segmentId, payload)
    setSegmentDialog(null)
    refresh()
  }

  async function handleDeleteSegment(segment) {
    await api.deleteSegment(campaignId, segment.id)
    setDeleteTarget(null)
    refresh()
  }

  async function handleDeleteCampaign() {
    await api.deleteCampaign(campaignId)
    navigate('/campaigns')
  }

  if (status === 'loading') return <LoadingState label="Loading campaign…" />
  if (status === 'error') return <ErrorState message={error} onRetry={refresh} />
  if (!campaign) return null

  // The backend refuses these mutations with a 403 regardless. Hiding the
  // controls is a courtesy so a visitor is told why, rather than discovering
  // it by clicking.
  const readOnly = isReadOnly(campaign)

  return (
    <div className="space-y-6">
      <Link
        to="/campaigns"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft transition-colors hover:text-ink"
      >
        <ArrowLeft size={15} aria-hidden="true" />
        Back to campaigns
      </Link>

      <div className="rounded-lg border border-line bg-surface p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={campaign.status} />
              {campaign.is_synthetic ? <SyntheticBadge /> : null}
              {readOnly ? (
                <Chip tone="accent" icon={Lock} title={SHOWCASE_READONLY_EXPLANATION}>
                  {SHOWCASE_READONLY_TITLE}
                </Chip>
              ) : null}
            </div>
            <h1 className="mt-2.5 font-serif text-2xl font-normal tracking-tight break-words text-ink">
              {campaign.title}
            </h1>
            <p className="mt-1 text-sm text-ink-soft">
              {campaign.issue_area} · {campaign.jurisdiction}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              to={`/messages?campaign=${campaign.id}`}
              className="inline-flex items-center gap-1.5 rounded-md focus-on-fill bg-accent px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover"
            >
              <Sparkles size={14} aria-hidden="true" />
              Open Message Studio
            </Link>
            <Link
              to={`/surveys?campaign=${campaign.id}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
            >
              <ClipboardList size={14} aria-hidden="true" />
              Survey Intelligence
            </Link>
            {readOnly ? null : (
              <>
                <Link
                  to={`/campaigns/${campaign.id}/edit`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ink"
                >
                  <Pencil size={14} aria-hidden="true" />
                  Edit
                </Link>
                <button
                  type="button"
                  onClick={() => setDeleteTarget('campaign')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-sm font-medium text-ink-soft transition-colors hover:border-caution/40 hover:text-caution"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  Delete
                </button>
              </>
            )}
          </div>
        </div>

        {readOnly ? (
          <p className="mt-3 rounded-md border border-accent/20 bg-accent-soft px-3 py-2 text-xs leading-relaxed text-ink-soft">
            {SHOWCASE_READONLY_EXPLANATION}
          </p>
        ) : null}

        <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-ink-muted">
          <div>
            <dt className="inline">Created </dt>
            <dd className="inline">{formatDateTime(campaign.created_at)}</dd>
          </div>
          <div>
            <dt className="inline">Updated </dt>
            <dd className="inline">{formatDateTime(campaign.updated_at)}</dd>
          </div>
        </dl>

        <div className="mt-6 space-y-5">
          <DetailField label="Objective">{campaign.objective}</DetailField>
          <DetailField label="Background">{campaign.background}</DetailField>
          <DetailField label="Proposed action">{campaign.proposed_action}</DetailField>
          <div className="grid gap-5 sm:grid-cols-2">
            <DetailListField label="Key facts" items={campaign.key_facts} />
            <DetailListField label="Guardrails" items={campaign.guardrails} />
          </div>
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold tracking-wide text-ink uppercase">
            <Users size={15} aria-hidden="true" />
            Audience segments
          </h2>
          {readOnly ? null : (
            <button
              type="button"
              onClick={() => setSegmentDialog('create')}
              className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-line-strong px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-accent hover:text-accent"
            >
              <Plus size={13} aria-hidden="true" />
              Add segment
            </button>
          )}
        </div>

        {campaign.segments.length === 0 ? (
          <div className="mt-3">
            <EmptyState
              icon={Users}
              title="No audience segments yet"
              description="Add a synthetic audience segment to capture a perspective this campaign should account for."
            />
          </div>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {campaign.segments.map((segment) => (
              <SegmentCard
                readOnly={readOnly}
                key={segment.id}
                segment={segment}
                onEdit={() => setSegmentDialog(segment)}
                onDelete={() => setDeleteTarget(segment)}
              />
            ))}
          </div>
        )}
      </div>

      {segmentDialog === 'create' ? (
        <SegmentFormDialog onClose={() => setSegmentDialog(null)} onSubmit={handleCreateSegment} />
      ) : null}
      {segmentDialog && segmentDialog !== 'create' ? (
        <SegmentFormDialog
          initialValues={segmentDialog}
          onClose={() => setSegmentDialog(null)}
          onSubmit={(payload) => handleUpdateSegment(segmentDialog.id, payload)}
        />
      ) : null}

      {deleteTarget === 'campaign' ? (
        <ConfirmDialog
          open
          title="Delete this campaign?"
          description={`"${campaign.title}" and its audience segments will be removed.`}
          onConfirm={handleDeleteCampaign}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
      {deleteTarget && deleteTarget !== 'campaign' ? (
        <ConfirmDialog
          open
          title="Remove this audience segment?"
          description={`"${deleteTarget.name}" will be removed from this campaign.`}
          onConfirm={() => handleDeleteSegment(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  )
}
