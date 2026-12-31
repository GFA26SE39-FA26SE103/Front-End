export function EventMeasurement({ metricValue, measurementType }: { metricValue: number; measurementType: string }) {
  const count = metricValue.toLocaleString('en-GB', { maximumFractionDigits: 4 });
  const people = `${count} ${metricValue === 1 ? 'person' : 'people'}`;
  switch (measurementType) {
    case 'PEOPLE_COUNT': return <><dt>Last zone count</dt><dd>{people}</dd></>;
    case 'CHECKOUT_QUEUE_LENGTH':
    case 'QUEUE_LENGTH': return <><dt>Last queue count</dt><dd>{people}</dd></>;
    case 'CROWD_DENSITY': return <><dt>Last crowd density</dt><dd>{metricValue.toLocaleString('en-GB', { maximumFractionDigits: 2 })} people/m²</dd></>;
    case 'WAITING_TIME': return <><dt>Last wait time</dt><dd>{count} min</dd></>;
    case 'CHECKOUT_CAPACITY': return <><dt>Last checkout load</dt><dd>{people} per staffed counter</dd></>;
    case 'CHECKOUT_UNATTENDED': return <><dt>Checkout counter</dt><dd>No one at the counter</dd></>;
    default: return <><dt>Last measurement</dt><dd>{count} (unit unavailable)</dd></>;
  }
}
