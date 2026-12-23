import type { ContactPerson } from '@erp/shared';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useLinkWithReturnTo } from '@/core/navigation/use-return-to';
import { Can } from '@/core/permissions/Can';
import { usePermission } from '@/core/permissions/use-permission';

/**
 * The (active) contact persons of a customer, supplier or lead on its View page, read-only: they
 * are typed in the owner's own form. A name opens the person on CRM → Contact Persons (with
 * `crm.contact.view`); "Add contact person" opens that screen's form with the owner chosen (with
 * `crm.contact.create`, and only when `addHref` is given). Both links carry `?returnTo=` this page,
 * so the person's form (Save / Cancel) comes back here.
 */
export function ContactPersonsCard({
  title,
  persons,
  withPrimary,
  personHref,
  addHref,
}: {
  title: string;
  persons: readonly ContactPerson[];
  /** Customer / supplier: mark the primary person. */
  withPrimary: boolean;
  /** The person's page (`contactPaths.view`). */
  personHref: (id: string) => string;
  /** The New form for this owner; `null` hides the button (e.g. a converted lead). */
  addHref: string | null;
}) {
  const canOpen = usePermission('crm.contact.view');
  const linkBack = useLinkWithReturnTo();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {addHref !== null && (
          <Can permission="crm.contact.create">
            <CardAction>
              <Button variant="outline" asChild>
                <Link to={linkBack(addHref)}>
                  <Plus />
                  Add contact person
                </Link>
              </Button>
            </CardAction>
          </Can>
        )}
      </CardHeader>
      <CardContent>
        {persons.length === 0 ? (
          <p className="text-muted-foreground">No contact persons.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Designation</TableHead>
                  <TableHead>Mobile</TableHead>
                  <TableHead>Email</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {persons.map((person) => (
                  <TableRow key={person.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {canOpen ? (
                          <Link className="underline" to={linkBack(personHref(person.id))}>
                            {person.name}
                          </Link>
                        ) : (
                          person.name
                        )}
                        {withPrimary && person.isPrimary && (
                          <Badge variant="outline">Primary</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{person.designation ?? '—'}</TableCell>
                    <TableCell>{person.mobile ?? '—'}</TableCell>
                    <TableCell>{person.email ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
