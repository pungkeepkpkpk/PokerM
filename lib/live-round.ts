export const MAX_MOVES = 60;
export const moveKinds = ["add","remove","adjust","reset","set"] as const;

export type Move = {
  id: string;
  playerId: string;
  kind: typeof moveKinds[number];
  cents: number | null;
  delta?: number;
};

export type LiveRound = {
  number: number;
  editing: boolean;
  entries: {id:string; cents:number|null}[];
  moves: Move[];
};

export type LivePayload = {
  players: {id:string; name:string}[];
  rounds: {id:string; number:number; revision:number}[];
  live: LiveRound | null;
  updatedAt: number | null;
};

export type SavedRoundView = Pick<LiveRound,"number"|"entries"|"moves">;
