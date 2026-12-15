// Panel component for the acme/dial control. LabFlow passes React in the props,
// so the module has no imports.
export default function Dial({ React, item, value, onChange }) {
  const min = Number(item.props.min ?? 0);
  const max = Number(item.props.max ?? 10);
  return React.createElement('input', {
    type: 'range', min, max, step: 0.1, value: Number(value ?? min),
    disabled: item.role === 'indicator',
    onChange: (e) => onChange(Number(e.target.value)),
    style: { width: '100%' },
  });
}
