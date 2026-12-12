export const MAX_CENTS = 100_000_000;
export const MAX_PLAYERS = 100;
export const MAX_ROUNDS = 1000;

export function amountToCents(value) {
  if (typeof value !== "string" || !/^[+-]?\d{1,7}(\.\d{1,2})?$/.test(value.trim())) return null;
  const amount = Math.round(Number(value) * 100);
  return Math.abs(amount) <= MAX_CENTS ? amount || 0 : null;
}

export function adjustAmount(amount, delta) {
  if (delta === 0) return "0";
  const cents = (amountToCents(amount) ?? 0) + delta;
  return String(Math.max(-MAX_CENTS, Math.min(MAX_CENTS, cents)) / 100);
}

export function nextRoundNumber(ledger) {
  return ledger?.nextRoundNumber ?? ((ledger?.rounds.at(-1)?.number ?? 0) + 1);
}

export function summarize({players, rounds}) {
  const balances = new Map(players.map(({id, name}) => [id, {id, name, cents: 0, count: 0}]));
  const checks = rounds.map(round => {
    let cents = 0;
    for (const entry of round.entries) {
      const player = balances.get(entry.id);
      player.cents += entry.cents;
      player.count++;
      cents += entry.cents;
    }
    return {number: round.number, cents};
  });
  const people = [...balances.values()].sort((a,b) => b.cents-a.cents || a.name.localeCompare(b.name));
  const difference = people.reduce((sum, player) => sum+player.cents, 0);
  const sol = difference ? {transfers: [], minimal: false} : settle(people.filter(p => p.cents));
  return {people, difference, checks, ...sol};
}

// The largest number of disjoint zero-sum groups gives the fewest transfers.
// Every connected component of a settlement must balance independently.
function zeroSumGroups(people) {
  const end = 1 << people.length;
  const sums = new Float64Array(end);
  const groups = new Uint8Array(end);
  const previous = new Uint16Array(end);

  for (let mask = 1; mask < end; mask++) {
    const low = mask & -mask;
    sums[mask] = sums[mask ^ low] + people[31 - Math.clz32(low)].cents;
    let best = -1;
    for (let remaining = mask; remaining; remaining &= remaining - 1) {
      const parent = mask ^ (remaining & -remaining);
      if (groups[parent] > best) {
        best = groups[parent];
        previous[mask] = parent;
      }
    }
    groups[mask] = best + (sums[mask] === 0 ? 1 : 0);
  }

  const result = [];
  let group = [];
  for (let mask = end - 1; mask; mask = previous[mask]) {
    const parent = previous[mask];
    group.push(people[31 - Math.clz32(mask ^ parent)]);
    if (sums[parent] === 0) {
      result.push(group);
      group = [];
    }
  }
  return result;
}

function settleGroup(people, preferExactMatch) {
  const charges = people.filter(p => p.cents < 0).map(p => ({person:p, left:-p.cents}));
  const credits = people.filter(p => p.cents > 0).map(p => ({person:p, left:p.cents}));
  const transfers = [];
  if (preferExactMatch) {
    for (const charge of charges) {
      const match = credits.find(c => c.left > 0 && c.left === charge.left);
      if (match) {
        transfers.push({from:charge.person.name, to:match.person.name, cents:charge.left});
        charge.left = 0;
        match.left = 0;
      }
    }
  }
  const owes = charges.filter(p => p.left).sort((a,b) => b.left-a.left);
  const gets = credits.filter(p => p.left).sort((a,b) => b.left-a.left);
  for (let i = 0, j = 0; i < owes.length && j < gets.length;) {
    const cents = Math.min(owes[i].left, gets[j].left);
    transfers.push({from:owes[i].person.name, to:gets[j].person.name, cents});
    owes[i].left -= cents;
    gets[j].left -= cents;
    if (!owes[i].left) i++;
    if (!gets[j].left) j++;
  }
  return transfers;
}

export function settle(people) {
  const minimal = people.length <= 15;
  const groups = minimal ? zeroSumGroups(people) : [people];
  return {transfers:groups.flatMap(group => settleGroup(group, !minimal)), minimal};
}
