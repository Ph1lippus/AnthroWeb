import { normalizeUnit } from './nutritionHydration';

/** Units offered by the saved-food Unit select. Volume units match the
 * hydration table so drinks that derive ml automatically stay available. */
export const FOOD_UNITS: Array<{ value: string; label: string }> = [
    { value: 'g', label: 'g · grams' },
    { value: 'kg', label: 'kg · kilograms' },
    { value: 'mg', label: 'mg · milligrams' },
    { value: 'oz', label: 'oz · ounces' },
    { value: 'lb', label: 'lb · pounds' },
    { value: 'ml', label: 'ml · millilitres' },
    { value: 'cl', label: 'cl · centilitres' },
    { value: 'dl', label: 'dl · decilitres' },
    { value: 'l', label: 'l · litres' },
    { value: 'cup', label: 'cup' },
    { value: 'glass', label: 'glass' },
    { value: 'fl oz', label: 'fl oz · fluid ounces' },
    { value: 'tbsp', label: 'tbsp · tablespoon' },
    { value: 'tsp', label: 'tsp · teaspoon' },
    { value: 'piece', label: 'piece' },
    { value: 'slice', label: 'slice' },
    { value: 'serving', label: 'serving' },
];

/** Include any custom unit already stored on a saved food so older templates
 * never show a blank Unit after the free-text field becomes a select. */
export const foodUnitOptions = (savedUnits: string[]): Array<{ value: string; label: string }> => {
    const known = new Set(FOOD_UNITS.map(option => normalizeUnit(option.value)));
    const extras = [...new Set(savedUnits.map(unit => unit.trim()).filter(Boolean))]
        .filter(unit => !known.has(normalizeUnit(unit)));
    return [
        ...FOOD_UNITS,
        ...extras.map(unit => ({ value: unit, label: unit })),
    ];
};
