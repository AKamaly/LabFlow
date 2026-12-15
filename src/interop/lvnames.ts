// Our names for the heap tags and object classes the decoder reads. The numbers are raw values seen in the public
// set; each one is recorded with a file and offset in docs/interop/FORMAT-NOTES.md (section 3.3 and 3.4). The names
// are ours, chosen for what the objects do, not taken from any NI source.
//
// LabVIEW is a trademark of National Instruments.
import primIds from '../../interop/prim-ids.json';

/** Tags (record ids). */
export const T = {
  object: 0x19,
  topObject: 0xf5,
  nodeList: 0x14e,
  planes: 0xc3,
  wireList: 0x108,
  termList: 0x12b,
  owner: 0x4f,
  frames: 0x5e,
  tunnelList: 0x137,
  bounds: 0x2d,
  termBounds: 0x129,
  termIndex: 0xde,
  callSlot: 0xdc,
  primId: 0xea,
  flags: 0xcb,
  typeIndex: 0x13a,
  data: 0x26c,
  dataObject: 0x53,
  parts: 0xe1,
  labelObj: 0x9e,
  text: 0x22,
  innerTunnel: 0x94,
  indexFlag: 0x27f,
  shiftPartnerList: 0xab,
  loopIndex: 0xa8,
  loopStop: 0x1be,
  loopCountRef: 0x1bd,
  caseEntries: 0x256,
  caseStrings: 0x258,
  entryLow: 0x1f,
  entryHigh: 0x20,
  entryFrame: 0x23,
  connectorPane: 0x45,
  connectorSlots: 0x49,
  slotRef: 0x1f,
  mainTerm: 0x50,
  elementList: 0x52,
  fieldIndex: 0x8a,
  activeFrame: 0x20,
  /** A loop tunnel's conditional terminal (class 374, FORMAT-NOTES.md 3.7.14). */
  condTerminal: 0x283,
  /** Back reference from a terminal object to the tunnel it belongs to. */
  tunnelBack: 0xaa,
} as const;

/** Object classes (the class attribute). */
export const C = {
  label: 10,
  panelObject: 18,
  constant: 19,
  term: 21,
  panelTerminal: 22,
  wire: 23,
  frame: 27,
  plane: 29,
  forLoop: 32,
  whileLoop: 33,
  loopTunnel: 34,
  loopCount: 38,
  shiftLeft: 39,
  shiftRight: 40,
  caseStructure: 44,
  caseTunnel: 45,
  caseSelector: 46,
  primitive: 47,
  subVi: 49,
  bundle: 52,
  unbundle: 54,
  buildArray: 58,
  concatStrings: 62,
  indexArray: 68,
  byName: 99,
  subViOther: 197,
  disable: 205,
  disableTunnel: 206,
  methodCall: 260,
  initArray: 276,
  methodCall2: 292,
  mergeErrors: 370,
  loopCondition: 374,
} as const;

interface PrimInfo { name: string; evidence: string }
const table = (primIds as { ids: Record<string, PrimInfo> }).ids;

/** The function name for a primitive id, when it is identified (interop/prim-ids.json). */
export function primName(id: number): string | undefined {
  return table[String(id)]?.name;
}

export function primTable(): Record<string, PrimInfo> {
  return table;
}
