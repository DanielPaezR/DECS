import { ListFilter, Search } from "lucide-react";

interface InventorySearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  filterValue: string;
  onFilterChange: (value: string) => void;
  filterOptions: { value: string; label: string }[];
  /** Texto para lectores de pantalla del filtro. */
  filterLabel: string;
}

/** Barra de busqueda con lupa + filtro por tipo (herramientas / materiales),
 * la misma en el Deposito y en la vista de cada tecnico. */
export function InventorySearchBar({
  value,
  onChange,
  placeholder,
  filterValue,
  onFilterChange,
  filterOptions,
  filterLabel,
}: InventorySearchBarProps) {
  return (
    <div className="inventory-search">
      <label className="inventory-search__field">
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
        />
        <Search size={20} aria-hidden="true" />
      </label>
      <label className="inventory-search__filter">
        <ListFilter size={20} aria-hidden="true" />
        <select value={filterValue} onChange={(event) => onFilterChange(event.target.value)} aria-label={filterLabel}>
          {filterOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
