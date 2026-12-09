import { KeyRound, LogOut } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { changePasswordPath, currentTarget } from '../auth/auth-redirects';
import { useAuthenticatedSession } from '../auth/session-context';
import { initials } from './initials';

/** Header user menu: who is logged in (name, company, role), change password, log out. */
export function UserMenu({ onLogout, loggingOut }: { onLogout: () => void; loggingOut: boolean }) {
  const { user, company, role } = useAuthenticatedSession();
  const location = useLocation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Account menu for ${user.name}`}>
          <Avatar>
            <AvatarFallback>{initials(user.name)}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel>
          <div className="flex flex-col">
            <span className="font-medium text-foreground">{user.name}</span>
            <span className="truncate">{user.email}</span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>
          <div className="flex flex-col">
            <span className="text-foreground">{company.name}</span>
            {role !== null && <span>{role.name}</span>}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link to={changePasswordPath(currentTarget(location))}>
              <KeyRound />
              Change password
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={loggingOut}
            onSelect={() => {
              onLogout();
            }}
          >
            <LogOut />
            {loggingOut ? 'Logging out…' : 'Log out'}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
