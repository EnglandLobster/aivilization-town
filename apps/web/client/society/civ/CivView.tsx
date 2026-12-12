/**
 * The multi-town comparison table of `/ui/society?civ=1` (W5 block Ⅱ, RFC W5 §5). Read-only: it
 * renders an observatory document it is given and never fetches or writes on its own. Mounting it
 * in the society app is a W5.F step (the app shell is not block Ⅱ's).
 */
import { civComparisonRows, type CivObservationDocument } from './model';

const cell = (value: number | 'no-data'): string =>
  value === 'no-data' ? '—' : Number.isInteger(value) ? String(value) : value.toFixed(2);

export function CivView({ document }: { readonly document: CivObservationDocument }) {
  const rows = civComparisonRows(document);
  return (
    <section className="civ-view">
      <header>
        {Object.entries(document.lamps).map(([name, lamp]) => (
          <span key={name} className={`civ-lamp civ-lamp-${lamp}`}>
            {name}: {lamp}
          </span>
        ))}
      </header>
      <table>
        <thead>
          <tr>
            <th>日</th>
            <th>镇</th>
            <th>人口</th>
            <th>工资中位数</th>
            <th>CPI</th>
            <th>个税（bp）</th>
            <th>存款利率（bp）</th>
            <th>落户净流入</th>
            <th>暂住净流入</th>
            <th>折返</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.townId}:${row.day}`}>
              <td>{row.day}</td>
              <td>{row.townId}</td>
              <td>{cell(row.population)}</td>
              <td>{cell(row.medianWage)}</td>
              <td>{cell(row.cpi)}</td>
              <td>{cell(row.personalTaxBps)}</td>
              <td>{cell(row.depositRateBps)}</td>
              <td>{row.netSettle}</td>
              <td>{row.netSojourn}</td>
              <td>{row.turnedBack}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
