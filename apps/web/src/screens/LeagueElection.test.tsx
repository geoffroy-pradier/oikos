// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HouseProvider } from '../house';
import en from '../locales/en.json';
import fr from '../locales/fr.json';

const state = vi.hoisted(() => ({
  views: {} as Record<string, unknown[] | null>,
  sent: [] as unknown[][],
  result: { ok: true } as { ok: boolean; error?: { code: string } },
}));
vi.mock('../data', () => ({
  useRows: (view: string) => {
    const rows = view in state.views ? (state.views[view] ?? null) : [];
    return { rows, failed: rows === null, reload: () => Promise.resolve(rows) };
  },
}));
vi.mock('../api', () => ({
  cityCommand: (...args: unknown[]) => {
    state.sent.push(args);
    return Promise.resolve(state.result);
  },
}));
const { LeagueElection } = await import('./LeagueElection');

const hours = (offset: number) => new Date(Date.now() + offset * 3_600_000).toISOString();
async function show(language: 'fr' | 'en' = 'fr') {
  const instance = i18next.createInstance();
  await instance.use(initReactI18next).init({
    resources: { fr: { translation: fr }, en: { translation: en } },
    lng: language,
    interpolation: { escapeValue: false },
  });
  const house = { id: 'h1', name: 'Test', cityId: 'c1', accessToken: 't', cityName: 'Kallistè' };
  return render(
    <I18nextProvider i18n={instance}>
      <HouseProvider
        value={{
          ...house,
          cityNames: { c1: 'Kallistè', c2: 'Thalassa' },
          citizenshipStatus: 'citizen',
        }}
      >
        <LeagueElection leagueId="l1" cityIds={['c1', 'c2']} />
      </HouseProvider>
    </I18nextProvider>,
  );
}
const archon = [{ house_id: 'h1', office: 'archon', ends_at: hours(100), in_office: true }];
const voting = {
  id: 'e1',
  voting_opens_at: hours(-2),
  voting_closes_at: hours(5),
  term_ends_at: hours(50),
  tallied_at: null,
  outcome: null,
  hegemon_city_id: null,
};
afterEach(() => {
  cleanup();
  state.views = {};
  state.sent = [];
  state.result = { ok: true };
});

describe('élection de l’hégémon (#743)', () => {
  it('l’archonte vote pour une cité membre, la commande part avec l’élection et la cité', async () => {
    state.views = { hegemon_elections: [voting], offices: archon };
    await show();
    fireEvent.click(await screen.findByRole('button', { name: 'Voter pour Thalassa' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]?.slice(0, 3)).toEqual([
      'league.voteHegemon',
      { electionId: 'e1', cityId: 'c2' },
      't',
    ]);
    expect(await screen.findByText(fr.league.done)).toBeTruthy();
  });

  it('un refus de l’API se dit près du bulletin', async () => {
    state.views = { hegemon_elections: [voting], offices: archon };
    state.result = { ok: false, error: { code: 'ALREADY_VOTED' } };
    await show();
    fireEvent.click(await screen.findByRole('button', { name: 'Voter pour Kallistè' }));
    expect((await screen.findByRole('alert')).textContent).toBe(fr.errors.ALREADY_VOTED);
  });

  it('une cité qui a voté le lit sans bouton ; un autre que l’archonte ne vote pas', async () => {
    state.views = {
      hegemon_elections: [voting],
      offices: archon,
      my_city_hegemon_ballots: [{ election_id: 'e1', city_id: 'c1' }],
    };
    await show();
    expect(await screen.findByText(fr.league.election.voted)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Voter pour/ })).toBeNull();
    cleanup();
    state.views = { hegemon_elections: [voting] };
    await show();
    expect(await screen.findByText(fr.league.election.archonOnly)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Voter pour/ })).toBeNull();
  });

  it('dépouillée : hégémon et voix ; égalité dite ; en anglais, sans mot français', async () => {
    const tallied = { ...voting, tallied_at: hours(-1), outcome: 'elected', hegemon_city_id: 'c1' };
    state.views = {
      hegemon_elections: [tallied],
      hegemon_election_results: [
        { election_id: 'e1', city_id: 'c2', votes: 1 },
        { election_id: 'e1', city_id: 'c1', votes: 2 },
      ],
    };
    await show();
    expect(await screen.findByText('Hégémon élu : Kallistè')).toBeTruthy();
    expect(screen.getByText('Kallistè : 2 voix')).toBeTruthy();
    cleanup();
    state.views = { hegemon_elections: [{ ...tallied, outcome: 'tie', hegemon_city_id: 'c2' }] };
    await show('en');
    expect(await screen.findByText('Tie: the outgoing hegemon is kept (Thalassa).')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Égalité|hégémon sortant/);
  });

  it('ligue dissoute avant le dépouillement : le dit, sans parler d’égalité ni d’élu', async () => {
    state.views = {
      hegemon_elections: [{ ...voting, tallied_at: hours(-1), outcome: 'dissolved' }],
    };
    await show();
    expect(await screen.findByText(fr.league.election.dissolved)).toBeTruthy();
    expect(screen.queryByText(/Égalité|Hégémon élu/)).toBeNull();
    cleanup();
    await show('en');
    expect(await screen.findByText(en.league.election.dissolved)).toBeTruthy();
  });
});
