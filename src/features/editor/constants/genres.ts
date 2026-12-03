export interface GenreOption {
  value: string;
  label: string;
}

export const AI_GENRE_OPTIONS: readonly GenreOption[] = [
  { value: 'auto', label: 'Auto (Inteligente)' },
  { value: 'pop', label: 'Pop / Electrónica / Synth' },
  { value: 'ballad', label: 'Balada / Acústica / R&B' },
  { value: 'rock', label: 'Rock / Indie / Punk' },
  { value: 'metal', label: 'Metal / Shred / Prog' },
  { value: 'funk', label: 'Funk / Hip-Hop / Urbano' },
  { value: 'duranguense', label: 'Duranguense / Regional / Banda' },
  { value: 'merengue', label: 'Merengue / Mambo' },
  { value: 'bachata', label: 'Bachata / Bolero' },
  { value: 'cumbia', label: 'Cumbia / Tropical / Vallenato' },
  { value: 'salsa', label: 'Salsa / Timba / Son' },
  { value: 'jazz', label: 'Jazz / Blues / Fusión' },
  { value: 'orchestral', label: 'Clásica / Soundtrack / Orquestal' },
] as const;

export const METADATA_GENRE_SUGGESTIONS: readonly string[] = [
  'Rock',
  'Pop',
  'Metal',
  'Duranguense',
  'Regional Mexicano',
  'Banda',
  'Merengue',
  'Bachata',
  'Cumbia',
  'Salsa',
  'Balada',
  'Funk / Urbano',
  'Jazz',
  'Blues',
  'Clásica / Soundtrack',
];
