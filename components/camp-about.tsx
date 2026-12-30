import { LinkifiedText } from './linkified-text';

export function CampAbout({ description }: { description?: string | null }) {
  return (
    <>
      <h2 className="font-display font-bold text-bark-700 dark:text-cream-100 text-lg mb-3">About</h2>
      <p className="text-bark-500 dark:text-cream-300 leading-relaxed">
        <LinkifiedText text={description?.trim() || 'No description yet. Check the camp website for program details.'} />
      </p>
    </>
  );
}
