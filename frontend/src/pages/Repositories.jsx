import RepoPicker from '../components/RepoPicker.jsx';
import { PageHeader } from '../components/ui.jsx';

export default function Repositories() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="GitHub" title="Repositories" description="The repositories you granted to the GitHub App. Choose one, pick an open pull request, and analyze it. Only repositories you are authorized for appear here." />
      <RepoPicker />
    </div>
  );
}
