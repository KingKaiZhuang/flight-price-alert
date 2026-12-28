// 提供手動查價與每日排程共用的成人數及新台幣預算欄位。

const adultOptions = Array.from({ length: 9 }, (_, index) => index + 1);

export function FareFields({ adults = 1, budget, onAdultsChange }: {
  adults?: number;
  budget?: number;
  onAdultsChange?: (adults: number) => void;
}) {
  return (
    <>
      <label className="field">
        <span>成人數</span>
        <select name="adults" defaultValue={adults} onChange={(event) => onAdultsChange?.(Number(event.target.value))}>
          {adultOptions.map((count) => <option key={count} value={count}>{count} 位成人</option>)}
        </select>
      </label>
      <label className="field">
        <span>整筆預算</span>
        <span className="currency-input">
          <span aria-hidden="true">NT$</span>
          <input name="budget" inputMode="numeric" maxLength={22} placeholder="10,000" defaultValue={budget} required aria-label="整筆新台幣預算" />
        </span>
      </label>
    </>
  );
}
