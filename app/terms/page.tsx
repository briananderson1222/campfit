import { publicMetadata } from '@/lib/seo/public-metadata';
import { TermsPage } from '@/components/premium/terms-page';

export const metadata = publicMetadata('/terms', 'Terms of use',
  'How CampFit works, and how Premium billing, renewal and cancellation work. Draft under review.');

export default function Terms() {
  return <TermsPage />;
}
