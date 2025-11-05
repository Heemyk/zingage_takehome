import { NavLink } from "react-router-dom";
import { 
  Home, 
  Network, 
  Database, 
  Upload, 
  BarChart3, 
  Activity,
  BookOpen
} from "lucide-react";

const navItems = [
  { to: "/", label: "Introduction", icon: Home },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
];

export const NavigationSidebar = () => {
  return (
    <nav className="fixed left-0 top-0 h-screen w-64 bg-sidebar border-r border-sidebar-border p-6 overflow-y-auto">
      <div className="mb-8">
        <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
          <Database className="w-6 h-6 text-primary" />
          ETL Notebook
        </h2>
        <p className="text-sm text-muted-foreground mt-1">Interactive Pipeline Story</p>
      </div>

      <div className="space-y-1">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2 rounded-md transition-colors ${
                isActive
                  ? "bg-sidebar-accent text-sidebar-primary font-medium"
                  : "text-sidebar-foreground hover:bg-sidebar-accent/50"
              }`
            }
          >
            <item.icon className="w-4 h-4" />
            <span className="text-sm">{item.label}</span>
          </NavLink>
        ))}
      </div>

      <div className="mt-8 pt-6 border-t border-sidebar-border">
        <p className="text-xs text-muted-foreground">
          Built with streaming ingestion, idempotent transforms, and comprehensive analytics.
        </p>
      </div>
    </nav>
  );
};
