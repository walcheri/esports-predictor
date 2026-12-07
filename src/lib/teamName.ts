export function isUnnamedTeam(name: string | null | undefined): boolean {
  if (!name?.trim()) return true;
  const lowerName = name.toLowerCase().trim();
  return (
    lowerName === "team 1" ||
    lowerName === "team 2" ||
    lowerName === "team a" ||
    lowerName === "team b" ||
    lowerName === "qualifier" ||
    lowerName === "tbd" ||
    lowerName === "tba" ||
    lowerName === "to be determined" ||
    lowerName === "to be announced" ||
    lowerName.startsWith("qualifier") ||
    lowerName.includes("winner of") ||
    lowerName.includes("loser of")
  );
}

export function matchHasNamedTeams(match: {
  isQualifier?: boolean;
  team1?: { name?: string | null };
  team2?: { name?: string | null };
}): boolean {
  if (match.isQualifier) return false;
  return !isUnnamedTeam(match.team1?.name) && !isUnnamedTeam(match.team2?.name);
}
