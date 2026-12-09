/**
 * One source for the visitor voting steps, shared by the landing page and the
 * voting guide tab so the two explanations cannot drift apart.
 */
export interface VotingStep {
  title: string;
  summary: string;
  detail: string;
  place: string;
  cardStatus: string;
}

export const VOTING_STEPS: readonly VotingStep[] = [
  {
    title: "Get your card",
    summary: "Buy a bingo card at the registration counter. Staff activate its award stubs on the spot.",
    detail: "Registration records your name and program, then activates the six award stubs printed at the bottom of your card. Stubs that were never activated cannot be used to vote.",
    place: "At the registration counter",
    cardStatus: "6 of 6 stubs active",
  },
  {
    title: "Collect stickers",
    summary: "Visit the booths and get a sticker from each team. Fill all 52 spots and you unlock a bonus round.",
    detail: "Every booth code on your card matches a booth in the hall. Try the demo, talk to the team, and they will place their sticker on your card.",
    place: "One sticker per booth",
    cardStatus: "26 of 52 stickers",
  },
  {
    title: "Vote with a stub",
    summary: "Tear off the stub for an award and hand it to the booth you choose. They scan it and keep it.",
    detail: "Each stub is printed with its award slot. The exhibitor scans the QR code to record your vote and keeps the stub, so it cannot be used twice.",
    place: "Scanned at the booth you choose",
    cardStatus: "Stub 3 given, 5 left",
  },
  {
    title: "Spin for merch",
    summary: "Filled every sticker spot? Bring your full card to the prize wheel and give it a spin for exclusive Itechtivity merch.",
    detail: "Each full card earns one spin. Show your card to the staff at the wheel, spin it, and take home whatever it lands on.",
    place: "Full cards only, one spin each",
    cardStatus: "52 of 52, spin unlocked",
  },
];

export const VOTING_RULES: readonly string[] = [
  "Each stub counts once. A stub that was already scanned is rejected.",
  "You can back the same project in different awards with different stubs.",
  "Not sure a stub is still unused? Check your card on this site before you vote.",
];
