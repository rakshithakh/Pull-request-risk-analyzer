import { Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Card, EmptyState } from '../components/ui.jsx';

export default function NotFound() {
  return <Card><EmptyState icon={Compass} title="Page not found" action={<Link to="/"><Button variant="primary">Back to the overview</Button></Link>}>That page does not exist.</EmptyState></Card>;
}
