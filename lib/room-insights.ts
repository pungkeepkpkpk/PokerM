export type Hand = {
  hand?: number; number?: number; result?: string; participants?: string[];
  moves?: { actor: string; move: string }[];
  pots?: { amount: number; winners?: string[]; refund?: string }[];
};
export type Balance = { name: string; cents: number };
export type Receipt = {
  closedAt: number; handCount: number; balances: Balance[]; history?: Hand[];
  players?: { name: string; bought: number; stack: number; cashedOut: number }[];
};

export function biggestHand(history: Hand[] = []) {
  return history.reduce<{ hand: Hand; amount: number; winners: string[] } | null>((best, hand) => {
    const pots = hand.pots?.filter(pot => pot.winners?.length) ?? [];
    const amount = pots.reduce((sum, pot) => sum + pot.amount, 0);
    return amount > (best?.amount ?? 0) ? { hand, amount, winners: [...new Set(pots.flatMap(pot => pot.winners ?? []))] } : best;
  }, null);
}

export function roomStandings(receipts: Receipt[]) {
  const players = new Map<string, { name: string; chips: number; won: number; played: number; largest: number; point: number[] }>();
  let recorded = 0;
  function player(name: string) {
    const id = name.normalize("NFKC").toLocaleLowerCase("en");
    if (!players.has(id)) players.set(id, { name, chips: 0, won: 0, played: 0, largest: 0, point: Array<number>(recorded).fill(0) });
    return players.get(id)!;
  }
  for (const receipt of [...receipts].sort((a, b) => a.closedAt - b.closedAt)) {
    for (const row of receipt.players ?? []) player(row.name).chips += row.stack + row.cashedOut - row.bought;
    for (const hand of receipt.history ?? []) {
      const awards = new Map<string, number>();
      for (const pot of hand.pots ?? []) {
        for (const name of pot.winners ?? []) awards.set(name, (awards.get(name) ?? 0) + pot.amount);
      }
      if (!awards.size) continue;
      for (const name of hand.participants ?? []) {
        const entry = player(name);
        entry.played++;
        if (awards.has(name)) entry.won++;
      }
      for (const [name, amount] of awards) {
        const entry = player(name);
        entry.largest = Math.max(entry.largest, amount);
      }
    }
    for (const entry of players.values()) entry.point.push(entry.chips);
    recorded++;
  }
  return [...players.values()].sort((a, b) => b.chips - a.chips || a.name.localeCompare(b.name, "th"));
}
