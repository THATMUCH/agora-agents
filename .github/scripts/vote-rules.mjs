/**
 * Numbers the proposal vote uses. GOVERNANCE.md describes the same rules.
 * Change both together.
 */
export const VOTE_RULES = {
  upThreshold: 10,
  downvoteFactor: 3,
  windowDays: 30,
  topN: 5,
  proposalLabel: "proposal",
  votingLabel: "status:voting",
  passedLabel: "status:vote-passed",
  topLabel: "top-voted",
};

export const MARKER_PASSED = "<!-- proposal-votes:vote-passed -->";
export const MARKER_CLOSED = "<!-- proposal-votes:not-planned -->";
