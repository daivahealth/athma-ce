'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormError } from './shared';

/** Asks for the reason a status change needs. Stays open, showing the error, until the action succeeds. */
export function ReasonDialog({
  open, onClose, title, description, confirmLabel, destructive, placeholder, busy, error, canConfirm = true, onConfirm, children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  placeholder?: string;
  busy?: boolean;
  error?: unknown;
  /** False while extra fields (children) are incomplete. */
  canConfirm?: boolean;
  onConfirm: (reason: string) => void;
  children?: ReactNode;
}) {
  const id = useId();
  const [reason, setReason] = useState('');
  useEffect(() => { if (open) setReason(''); }, [open]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={id}>Reason *</Label>
            <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} className="min-h-[70px]" />
          </div>
          {children}
          <FormError error={error} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Back</Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={() => onConfirm(reason.trim())} disabled={busy || !reason.trim() || !canConfirm}>
            {busy ? 'Saving...' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
