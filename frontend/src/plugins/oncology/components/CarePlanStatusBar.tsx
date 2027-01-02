'use client';

import { useState } from 'react';
import { CheckCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useApproveOncologyCarePlan, useUpdateOncologyCarePlan } from '@/plugins/oncology/hooks/use-oncology';
import type { OncologyCarePlan } from '@/plugins/oncology/types';
import { ReasonDialog } from './ReasonDialog';
import { FormError, StatusBadge } from './shared';
import { StatusHistory } from './StatusHistory';

type Target = 'active' | 'on_hold' | 'completed' | 'cancelled';
const ACTIONS: Record<string, { to: Target; label: string }[]> = {
  draft: [{ to: 'cancelled', label: 'Cancel Plan' }],
  active: [{ to: 'on_hold', label: 'Hold' }, { to: 'completed', label: 'Complete' }, { to: 'cancelled', label: 'Cancel Plan' }],
  on_hold: [{ to: 'active', label: 'Resume' }, { to: 'completed', label: 'Complete' }, { to: 'cancelled', label: 'Cancel Plan' }],
};

/** Where the plan stands and the steps open from here. Hold and cancel ask for a reason. */
export function CarePlanStatusBar({ carePlan }: { carePlan: OncologyCarePlan }) {
  const approve = useApproveOncologyCarePlan();
  const update = useUpdateOncologyCarePlan();
  const [asking, setAsking] = useState<'on_hold' | 'cancelled' | null>(null);
  const busy = approve.isPending || update.isPending;
  const hasModality = (carePlan.planned_modalities ?? []).some((m) => m.modality);
  const change = (to: Target, statusReason?: string) =>
    update.mutate({ id: carePlan.id, data: { status: to, statusReason } }, { onSuccess: () => setAsking(null) });

  return (
    <Card className="hover:translate-y-0">
      <CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <StatusBadge status={carePlan.status} />
            {carePlan.status === 'draft' && (
              <span className="text-muted-foreground">
                {hasModality ? 'Save your changes, then approve to make the plan active.' : 'Add and save a modality before approving.'}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {carePlan.status === 'draft' && (
              <Button size="sm" disabled={busy || !hasModality} onClick={() => approve.mutate(carePlan.id)}>
                <CheckCircle className="mr-2 h-4 w-4" />Approve Saved Plan
              </Button>
            )}
            {(ACTIONS[carePlan.status] ?? []).map(({ to, label }) => (
              <Button
                key={to} size="sm" variant="outline" disabled={busy}
                className={to === 'cancelled' ? 'text-destructive hover:text-destructive' : undefined}
                onClick={() => (to === 'on_hold' || to === 'cancelled' ? setAsking(to) : change(to))}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
        <FormError error={approve.error ?? (asking ? undefined : update.error)} fallback="The status could not be changed. Try again." />
        <StatusHistory changes={carePlan.status_history} />
      </CardContent>
      <ReasonDialog
        open={!!asking} onClose={() => setAsking(null)}
        title={asking === 'on_hold' ? 'Hold this care plan' : 'Cancel this care plan'}
        confirmLabel={asking === 'on_hold' ? 'Hold Plan' : 'Cancel Plan'}
        destructive={asking === 'cancelled'} busy={update.isPending} error={update.error}
        onConfirm={(reason) => { if (asking) change(asking, reason); }}
      />
    </Card>
  );
}
