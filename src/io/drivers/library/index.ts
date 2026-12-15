// The driver files LabFlow ships. Add a hand-written driver here (keep the list sorted).
import genericScpiDmm from './generic-scpi-dmm.lfdriver.json';
import genericScpiPsu from './generic-scpi-psu.lfdriver.json';
import simDmm from './sim-dmm.lfdriver.json';
import simPsu from './sim-psu.lfdriver.json';
import simScope from './sim-scope.lfdriver.json';
import tfDynamicLoadRigolTechnologiesDl3031a from './tf-dynamic-load-rigol-technologies-dl3031a.lfdriver.json';
import tfFunctionGeneratorUniTUtg1022x from './tf-function-generator-uni-t-utg1022x.lfdriver.json';
import tfMultimeterUniTUt8805e from './tf-multimeter-uni-t-ut8805e.lfdriver.json';
import tfMultimeterUniTUt8806e from './tf-multimeter-uni-t-ut8806e.lfdriver.json';
import tfOscilloscopeRigolMso5074 from './tf-oscilloscope-rigol-mso5074.lfdriver.json';
import tfPowerSupplyRohdeSchwarzHmc8043 from './tf-power-supply-rohde-schwarz-hmc8043.lfdriver.json';
import tfPowerSupplyUniTUdp3305sE from './tf-power-supply-uni-t-udp3305s-e.lfdriver.json';

export const LIBRARY_FILES: Record<string, unknown> = {
  'generic-scpi-dmm.lfdriver.json': genericScpiDmm,
  'generic-scpi-psu.lfdriver.json': genericScpiPsu,
  'sim-dmm.lfdriver.json': simDmm,
  'sim-psu.lfdriver.json': simPsu,
  'sim-scope.lfdriver.json': simScope,
  'tf-dynamic-load-rigol-technologies-dl3031a.lfdriver.json': tfDynamicLoadRigolTechnologiesDl3031a,
  'tf-function-generator-uni-t-utg1022x.lfdriver.json': tfFunctionGeneratorUniTUtg1022x,
  'tf-multimeter-uni-t-ut8805e.lfdriver.json': tfMultimeterUniTUt8805e,
  'tf-multimeter-uni-t-ut8806e.lfdriver.json': tfMultimeterUniTUt8806e,
  'tf-oscilloscope-rigol-mso5074.lfdriver.json': tfOscilloscopeRigolMso5074,
  'tf-power-supply-rohde-schwarz-hmc8043.lfdriver.json': tfPowerSupplyRohdeSchwarzHmc8043,
  'tf-power-supply-uni-t-udp3305s-e.lfdriver.json': tfPowerSupplyUniTUdp3305sE,
};
