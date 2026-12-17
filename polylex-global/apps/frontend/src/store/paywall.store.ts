import { create } from 'zustand';
import type { MeteredFeature, PlanTier } from '@/api/billing';

export type PaywallTrigger = MeteredFeature | 'profile' | 'plan_page';

interface PaywallState {
  isOpen: boolean;
  trigger: PaywallTrigger | null;
  tier: PlanTier | null;
  open: (trigger: PaywallTrigger, tier?: PlanTier) => void;
  close: () => void;
}

export const usePaywallStore = create<PaywallState>()((set) => ({
  isOpen: false,
  trigger: null,
  tier: null,
  open: (trigger, tier) => set({ isOpen: true, trigger, tier: tier ?? null }),
  close: () => set({ isOpen: false }),
}));
