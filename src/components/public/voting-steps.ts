/**
 * One source for the visitor voting steps, shared by the landing page and the
 * voting guide tab so the two explanations cannot drift apart.
 */
export interface VotingStep {
  title: string;
  summary: string;
  detail: string;
}

export const VOTING_STEPS: readonly VotingStep[] = [
  {
    title: "Get your card",
    summary: "Buy a bingo card at the registration counter. Staff activate its award stubs on the spot.",
    detail: "Registration records your name and program, then activates the six award stubs printed at the bottom of your card. Stubs that were never activated cannot be used to vote.",
  },
  {
    title: "Collect stickers",
    summary: "Visit the booths and get a sticker from each team. A full card enters you for Itechtivity merch.",
    detail: "Every booth code on your card matches a booth in the hall. Try the demo, talk to the team, and they will place their sticker on your card.",
  },
  {
    title: "Vote with a stub",
    summary: "Tear off the stub for an award and hand it to the booth you choose. They scan it and keep it.",
    detail: "Each stub is printed with its award slot. The exhibitor scans the QR code to record your vote and keeps the stub, so it cannot be used twice.",
  },
];

export const VOTING_RULES: readonly string[] = [
  "Each stub counts once. A stub that was already scanned is rejected.",
  "You can back the same project in different awards with different stubs.",
  "Not sure a stub is still unused? Check your card on this site before you vote.",
];
