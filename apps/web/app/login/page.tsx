import { isPublicDemo, PUBLIC_DEMO_PASSWORD } from '../../../../packages/host/src/public-demo';
import LoginForm from './login-form';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return <LoginForm demoPassword={isPublicDemo() ? PUBLIC_DEMO_PASSWORD : null} />;
}
