/** Ligne d'un récapitulatif chiffré de feuille : le terme, puis sa valeur, plus gras pour le total. */
export function SummaryLine(props: { term: string; text: string; strong?: boolean }) {
  return (
    <div
      className={`flex flex-wrap justify-between gap-x-4 py-2 ${props.strong ? 'font-semibold' : ''}`}
    >
      <dt className={props.strong ? '' : 'text-muted-foreground'}>{props.term}</dt>
      <dd>{props.text}</dd>
    </div>
  );
}
