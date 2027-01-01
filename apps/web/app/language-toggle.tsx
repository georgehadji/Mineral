import { setLanguage } from '../lib/actions';
import { chosenLang } from '../lib/chosen-lang';

/** Names the language a press leads to, in that language. A form, so it works before the script loads. */
export async function LanguageToggle() {
  const next = (await chosenLang()) === 'el' ? 'en' : 'el';
  return (
    <form action={setLanguage} className="inline language">
      <input type="hidden" name="lang" value={next} />
      <button type="submit" lang={next}>
        {next === 'el' ? 'Ελληνικά' : 'English'}
      </button>
    </form>
  );
}
