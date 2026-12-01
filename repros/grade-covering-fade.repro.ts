// Under a bridge or inside a tunnel, the traffic on top of that structure
// fades with its deck/roof: cars on the bridge deck, or on the ground road
// over the tunnel roof. Cars elsewhere stay solid.
import { CityMap, WORLD_SIZE } from '../src/game/cityMap';
import { coveringStructure, GradeEntity, GradeStructure, gradeLift, isAboveCovering } from '../src/game/gradeSeparation';

const map = new CityMap();
const structures = map.gradeStructures;
const failures: string[] = [];

/** A point on the covered middle of a structure's centerline. */
const coveredPoint = (structure: GradeStructure) => {
  const sample = structure.samples.find((point) => gradeLift(structure, point.s) >= 1);
  if (!sample) throw new Error(`${structure.roadId}: no covered sample`);
  return sample;
};

const check = (kind: 'bridge' | 'tunnel') => {
  const structure = structures.find((candidate) => candidate.kind === kind);
  if (!structure) { failures.push(`no ${kind} on the map`); return; }
  const point = coveredPoint(structure);
  const upper = kind === 'bridge' ? 'bridge' : 'ground';
  const lower = kind === 'bridge' ? 'ground' : 'tunnel';

  const player: GradeEntity = { x: point.x, y: point.y, gradeLevel: lower, gradeZone: 'covered' };
  const covering = coveringStructure(structures, player);
  if (covering !== structure) { failures.push(`${kind}: player below is not reported as covered by it`); return; }

  const onTop: GradeEntity = { x: point.x, y: point.y, gradeLevel: upper, gradeZone: 'covered' };
  if (!isAboveCovering(structures, covering, onTop)) failures.push(`${kind}: car on top over the player does not fade`);

  const besidePlayer: GradeEntity = { x: point.x, y: point.y, gradeLevel: lower, gradeZone: 'covered' };
  if (isAboveCovering(structures, covering, besidePlayer)) failures.push(`${kind}: car on the player's own level fades`);

  const farAway: GradeEntity = { x: WORLD_SIZE / 2 + 7, y: WORLD_SIZE / 2 + 7, gradeLevel: 'ground', gradeZone: 'none' };
  if (isAboveCovering(structures, covering, farAway)) failures.push(`${kind}: car far from the structure fades`);

  // Nothing covers a player standing on top of the structure, so nothing fades.
  const playerOnTop: GradeEntity = { x: point.x, y: point.y, gradeLevel: upper, gradeZone: 'covered' };
  const noCover = coveringStructure(structures, playerOnTop);
  if (noCover) failures.push(`${kind}: player on top is reported as covered`);
  if (isAboveCovering(structures, noCover, onTop)) failures.push(`${kind}: cars fade while the player is not covered`);
};

check('bridge');
check('tunnel');

if (failures.length > 0) {
  for (const failure of failures) console.error(`grade-covering-fade: FAIL - ${failure}`);
  process.exit(1);
}
console.log('grade-covering-fade: OK - traffic over the deck/roof above the player fades, the rest stays solid');
