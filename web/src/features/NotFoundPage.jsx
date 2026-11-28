import { Link, useRouteError } from 'react-router-dom';
import { ButtonLink } from '../components/ui/Button.jsx';
import { Icon } from '../components/ui/Icons.jsx';
import { Card } from '../components/ui/Surface.jsx';
import { EmptyState } from '../components/ui/Feedback.jsx';

/** Unknown URL inside the app shell. */
export function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        icon="search"
        title="Page not found"
        description="The address you opened does not exist in this application."
        action={
          <ButtonLink to="/" icon="dashboard">
            Back to dashboard
          </ButtonLink>
        }
      />
    </Card>
  );
}
