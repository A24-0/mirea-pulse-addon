package sqlite

import (
	"context"
	"pulse-backend/internal/domain"
)

func (s *Store) ListGroupStudents(ctx context.Context, group string, demo bool) ([]domain.User, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,display_name FROM users WHERE group_title=? AND (auth_source='demo')=? AND role IN ('student','starosta') ORDER BY display_name,id`, group, demo)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var people []domain.User
	for rows.Next() {
		var u domain.User
		if err := rows.Scan(&u.ID, &u.DisplayName); err != nil {
			return nil, err
		}
		people = append(people, u)
	}
	return people, rows.Err()
}
