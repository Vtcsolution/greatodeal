/**
 * Places where the deal desk, the demo reader and the LinkedIn desk hand a moment to the closing desk:
 * a "yes, let's start" and a plan asked for inside a demo. Filled in by closeDesk.ts when it loads; empty
 * (nothing happens) until then. Kept apart so those modules need not import the closing desk.
 */
export const closeHooks = {
  /** They said yes to starting. True when the closing desk took it (a pilot started and its email went). */
  onStart: async (_who: { companyId?: number; liChatId?: string }): Promise<boolean> => false,
  /** Inside their demo they asked for a plan ("Asked for the Growth plan"). */
  onPlanAsked: async (_demoId: number, _text: string): Promise<void> => undefined,
  /** One line for the AI that writes answers: the free pilot it may offer. Empty while closing is off. */
  pilotLine: async (): Promise<string> => '',
};
