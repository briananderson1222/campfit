import { describe, expect, it } from 'vitest';
import { staffSignals } from '@/lib/ingestion/staff-signals';

const page = (body: string) => `<html><body><main>${body}</main></body></html>`;

describe('staffSignals', () => {
  it('flags explicit staff facts as categories only', () => {
    const html = page(`
      <h2>Meet Our Camp Director Jane Q. Smith</h2>
      <p>Questions about camp? Contact the program office: (303) 555-0142</p>
      <p>We keep a 1:8 staff ratio for all campers.</p>
      <p>All counselors are CPR and First Aid certified.</p>`);
    const signals = staffSignals(html);
    expect(signals).toEqual(['director', 'contact', 'ratio', 'qualifications']);
    expect(JSON.stringify(signals)).not.toMatch(/Jane|555|1:8/);
  });

  it('accepts a named director written either way and a spelled-out ratio', () => {
    expect(staffSignals(page('<p>Maria Lopez, Summer Camp Director</p>'))).toEqual(['director']);
    expect(staffSignals(page('<p>Camp Director: Sam Lee</p>'))).toEqual(['director']);
    expect(staffSignals(page('<p>Camp Director: Zoë García</p>'))).toEqual(['director']);
    expect(staffSignals(page('<p>Kieran O’Boyle, Camp Director</p>'))).toEqual(['director']);
    expect(staffSignals(page('<li>One counselor for every 6 campers</li>'))).toEqual(['ratio']);
    expect(staffSignals(page('<p>Email registration questions to camp@example.org</p>'))).toEqual(['contact']);
  });

  it('ignores unnamed roles, times, hiring and unrelated numbers', () => {
    const html = page(`
      <h2>Meet Our Camp Director</h2>
      <p>Camp Director Training Week</p>
      <p>Now hiring: Camp Director Jane Smith wants you. Apply today. CPR certified staff preferred.</p>
      <p>Drop-off 1:15 pm, pick-up 4:30 pm. Ages 5 to 12.</p>
      <p>Ratio of 1:30 pm sessions to mornings</p>
      <p>Call (303) 555-0142 for a free estimate.</p>`);
    expect(staffSignals(html)).toEqual([]);
  });

  it('skips page chrome, forms, testimonials, classes and host family checks', () => {
    const html = `<html><body>
      <header>Camp Director: Jane Smith</header>
      <footer>Contact the camp office: info@example.org · (303) 555-0142</footer>
      <form><label>Camp Director: Ann Ray</label><input name="phone"></form>
      <script>var t = "staff ratio 1:8";</script>
      <blockquote>All staff are CPR certified!</blockquote>
      <div class="testimonials"><p>Staff ratio 1:6 was great</p></div>
      <p>"My daughter loved the counselors, all First Aid trained."</p>
      <p>Campers learn CPR and first aid from our instructors.</p>
      <p>All host families and staff pass a background check.</p>
      <div hidden>Camp Director: Lee Park</div>
    </body></html>`;
    expect(staffSignals(html)).toEqual([]);
  });
});
