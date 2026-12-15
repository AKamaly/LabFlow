// LabFlow's reader for LabVIEW resource files (Phase 12). See docs/interop/vi-format.md and docs/interop/LEGAL.md.
// LabVIEW is a trademark of National Instruments.
export { InteropError, Bytes, Cursor, decodeMacRoman } from './bytes';
export * from './format';
export { HEAP_ROOT, readHeap, type ReadHeapOptions } from './heap';
export { findBlock, listBaseNameResolver, readRsrc, readStrList, sectionOf, type NameContext, type ReadRsrcOptions, type RsrcBlock, type RsrcFile, type RsrcSection } from './rsrc';
export { readTypeDescriptors, type ReadTypeDescriptorsOptions } from './typedesc';
export { DIAGRAM_REMOVED_MESSAGE, PROTECTED_MESSAGE, readDiagramHeap, readLlb, readPanelHeap, viInfo, type ViInfo } from './vi';
export * from './decoded';
export { checkFunctionMap, FunctionMap, loadFunctionMap, normalizeName, type Fidelity, type MapEntry, type MapPort } from './function-map';
export { coverageReport, formatCoverage, functionUses, COVERAGE_BAR, type CoverageReport } from './coverage';
export { connectorIds, itemIds, programName, safeId, translateDecoded, translateVi, type TranslateContext, type TranslateReport, type TranslateResult } from './translate';
