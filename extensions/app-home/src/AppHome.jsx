import {render} from 'preact';
import {LocationProvider, ErrorBoundary, Router, Route} from 'preact-iso';

import HomePage from './pages/HomePage.jsx';
import FaqPage from './pages/FaqPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import SalesPage from './pages/SalesPage.jsx';
import SalePage from './pages/SalePage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

export default async () => {
  render(<App />, document.body);
};

function App() {
  return (
    <LocationProvider>
      <s-app-nav>
        <s-link href="/sales">Sales</s-link>
        <s-link href="/settings">Settings</s-link>
      </s-app-nav>
      <ErrorBoundary>
        <Router>
          <Route path="/" component={HomePage} />
          <Route path="/faq/:id" component={FaqPage} />
          <Route path="/sales" component={SalesPage} />
          <Route path="/sales/:id" component={SalePage} />
          <Route path="/settings" component={SettingsPage} />
          <Route default component={NotFoundPage} />
        </Router>
      </ErrorBoundary>
    </LocationProvider>
  );
}
