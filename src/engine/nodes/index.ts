// Registers every built-in node. Other lanes append their register calls below.
import type { NodeRegistry } from '../registry';
import { registerBinary } from './binary';
import { registerCompare } from './compare';
import { registerConfigFile } from './config-file';
import { registerDatalog } from './datalog';
import { registerDb } from './db';
import { registerErrors } from './errors';
import { registerFiles } from './files';
import { registerInstruments } from './instruments';
import { registerExcel } from './excel';
import { registerImage } from './image';
import { registerBits } from './bits';
import { registerConvert } from './convert';
import { registerFormula } from './formula';
import { registerJson } from './json';
import { registerLists } from './lists';
import { registerListsExt } from './lists-ext';
import { registerLogic } from './logic';
import { registerModbus } from './modbus';
import { registerNetwork } from './network';
import { registerRawNet } from './rawnet';
import { registerMathExt } from './math-ext';
import { registerNative } from './native';
import { registerNumeric } from './numeric';
import { registerRecords } from './records';
import { registerReports } from './reports';
import { registerSignals } from './signals';
import { registerText } from './text';
import { registerTextExt } from './text-ext';
import { registerTiming } from './timing';
import { registerTimeExt } from './time-ext';
import { registerDsp } from './dsp';
import { registerControl } from './control';
import { registerLvBridge } from './lvbridge';
import { registerVariants } from './variants';
import { registerTest } from './test';
import { registerClassInstruments } from './classes-instr';
import { registerSync } from './sync';
import { registerDialogs } from './dialogs';
import { registerProgram } from './program';
import { registerInterop } from './interop';
import { registerObjects } from './objects';
import { registerAsync } from './async';
import { registerPanelRef } from './panelref';
import { registerFeedback } from './feedback';
import { registerTdms } from './tdms';
import { registerXml } from './xml';
import { registerPython } from './python';
import { registerWaveform } from './waveform';
import { registerAnalysis } from './analysis';
import { registerFlatten } from './flatten';

export function registerAll(reg: NodeRegistry): void {
  registerNumeric(reg);
  registerLogic(reg);
  registerCompare(reg);
  registerText(reg);
  registerLists(reg);
  registerRecords(reg);
  registerErrors(reg);
  registerTiming(reg);
  registerModbus(reg);
  registerInstruments(reg);
  registerFiles(reg);
  registerSignals(reg);
  registerReports(reg);
  registerExcel(reg);
  registerImage(reg);
  registerBinary(reg);
  registerConfigFile(reg);
  registerDatalog(reg);
  registerDb(reg);
  registerNetwork(reg);
  // Raw TCP and UDP sockets.
  registerRawNet(reg);
  // Number types, math, conversions, bits, formula.
  registerMathExt(reg);
  registerConvert(reg);
  registerBits(reg);
  registerFormula(reg);
  // Text, 2D lists, JSON, time.
  registerTextExt(reg);
  registerListsExt(reg);
  registerJson(reg);
  registerTimeExt(reg);
  registerDsp(reg);
  registerControl(reg);
  registerLvBridge(reg);
  registerVariants(reg);
  registerNative(reg);
  // Unit test nodes.
  registerTest(reg);
  // Instrument classes driven by driver files.
  registerClassInstruments(reg);
  // Queues, notifiers, semaphores, user events.
  registerSync(reg);
  // Dialogs and program control.
  registerDialogs(reg);
  registerProgram(reg);
  // The translator's placeholder for untranslated functions.
  registerInterop(reg);
  // Classes.
  registerObjects(reg);
  // Async calls.
  registerAsync(reg);
  // Panel references, property and action nodes, shared values.
  registerPanelRef(reg);
  // The Feedback Node (compiled by compile.ts, listed here for the palette and the node reference).
  registerFeedback(reg);
  // TDMS files, XML, Python calls.
  registerTdms(reg);
  registerXml(reg);
  registerPython(reg);
  // Analysis lane: waveform parts and attributes, analysis and linear algebra, flatten and type cast.
  registerWaveform(reg);
  registerAnalysis(reg);
  registerFlatten(reg);
}
