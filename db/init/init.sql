CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL
        CHECK (role IN ('customer', 'employee', 'owner')),
    loyalty_progress SMALLINT NOT NULL DEFAULT 0
        CHECK (loyalty_progress BETWEEN 0 AND 10),
    loyalty_discount_status VARCHAR(12) NOT NULL DEFAULT 'none'
        CHECK (loyalty_discount_status IN ('none', 'available', 'reserved')),
    loyalty_discount_reservation_id INTEGER,
    loyalty_progress_version SMALLINT NOT NULL DEFAULT 2,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE theatres (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100),
    city VARCHAR(100) NOT NULL,
	phone_number VARCHAR(30),
	address VARCHAR(100) NOT NULL
);

CREATE TABLE rooms (
    id SERIAL PRIMARY KEY,
    theatre_id INTEGER NOT NULL REFERENCES theatres(id),
    room_number INTEGER NOT NULL,
    capacity INTEGER NOT NULL,
    wheelchair_capacity INTEGER DEFAULT (10),
    UNIQUE (theatre_id, room_number)
);


CREATE TABLE seats (
    id SERIAL PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id),
    row_number INTEGER NOT NULL CHECK (row_number <> 13),
    seat_number INTEGER NOT NULL CHECK (seat_number > 0),
    column_position INTEGER NOT NULL,
    is_client_reserved BOOLEAN DEFAULT FALSE,
    is_wheelchair BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (room_id, row_number, seat_number)
);

--insert seats for rooms 1-4
INSERT INTO seats (
    room_id,
    row_number,
    seat_number,
    column_position,
    is_client_reserved
)
WITH seat_positions AS (
    SELECT
        seat_index,
        ((seat_index - 1) / 10) + 1 AS row_index,
        ((seat_index - 1) % 10) + 1 AS column_position
    FROM generate_series(1, 100) AS seat_index
)
SELECT
    1,
    CASE
        WHEN row_index < 13 THEN row_index
        ELSE row_index + 1
    END,
    seat_index,
    column_position,
    FALSE
FROM seat_positions;

INSERT INTO seats (
    room_id,
    row_number,
    seat_number,
    column_position,
    is_client_reserved
)
WITH seat_positions AS (
    SELECT
        seat_index,
        ((seat_index - 1) / 10) + 1 AS row_index,
        ((seat_index - 1) % 10) + 1 AS column_position
    FROM generate_series(1, 200) AS seat_index
)
SELECT
    2,
    CASE
        WHEN row_index < 13 THEN row_index
        ELSE row_index + 1
    END,
    seat_index,
    column_position,
    FALSE
FROM seat_positions;

INSERT INTO seats (
    room_id,
    row_number,
    seat_number,
    column_position,
    is_client_reserved
)
WITH seat_positions AS (
    SELECT
        seat_index,
        ((seat_index - 1) / 10) + 1 AS row_index,
        ((seat_index - 1) % 10) + 1 AS column_position
    FROM generate_series(1, 100) AS seat_index
)
SELECT
    3,
    CASE
        WHEN row_index < 13 THEN row_index
        ELSE row_index + 1
    END,
    seat_index,
    column_position,
    FALSE
FROM seat_positions;

INSERT INTO seats (
    room_id,
    row_number,
    seat_number,
    column_position,
    is_client_reserved
)
WITH seat_positions AS (
    SELECT
        seat_index,
        ((seat_index - 1) / 10) + 1 AS row_index,
        ((seat_index - 1) % 10) + 1 AS column_position
    FROM generate_series(1, 200) AS seat_index
)
SELECT
    4,
    CASE
        WHEN row_index < 13 THEN row_index
        ELSE row_index + 1
    END,
    seat_index,
    column_position,
    FALSE
FROM seat_positions;

INSERT INTO seats (
    room_id,
    row_number,
    seat_number,
    column_position,
    is_client_reserved,
    is_wheelchair
)
SELECT
    room.room_id,
    0,
    wheelchair_space.seat_number,
    wheelchair_space.seat_number,
    FALSE,
    TRUE
FROM (VALUES (1), (2), (3), (4)) AS room(room_id)
CROSS JOIN generate_series(1, 10) AS wheelchair_space(seat_number);


CREATE TABLE movies (
	id SERIAL PRIMARY KEY,
	tmdb_id INTEGER UNIQUE,
	title TEXT NOT NULL,
	duration_minutes INTEGER NOT NULL DEFAULT 1,
	trailer_url TEXT,
	image_url TEXT,
	image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
	description TEXT,
	age_rating VARCHAR(20),
	premiere_date DATE,
	genres JSONB NOT NULL DEFAULT '[]'::jsonb,
	director TEXT,
	main_cast JSONB NOT NULL DEFAULT '[]'::jsonb,
	featured BOOLEAN NOT NULL DEFAULT FALSE,
	featured_position INTEGER
);

CREATE TABLE showtimes (
	id SERIAL PRIMARY KEY,
	movie_id INTEGER NOT NULL REFERENCES movies(id),
	room_id INTEGER NOT NULL REFERENCES rooms(id),
	start_time TIMESTAMP NOT NULL,
	ticket_price DECIMAL(10,2) NOT NULL CHECK (ticket_price >= 0),
	first_screening BOOLEAN DEFAULT FALSE
);

CREATE TABLE reservations (
	id SERIAL PRIMARY KEY,
	user_id INTEGER REFERENCES users(id),
	customer_name VARCHAR(100) NOT NULL,
	customer_email VARCHAR(100) NOT NULL,
	showtime_id INTEGER NOT NULL REFERENCES showtimes(id),
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	expires_at TIMESTAMP,
	total_price DECIMAL(10,2),
	status VARCHAR(20) NOT NULL DEFAULT 'pending_payment'
		CHECK (status IN ('pending_payment', 'paid', 'expired', 'cancelled')),
	loyalty_discount_applied BOOLEAN NOT NULL DEFAULT FALSE,
	loyalty_discount_earned_in_reservation BOOLEAN NOT NULL DEFAULT FALSE,
	stripe_checkout_session_id TEXT UNIQUE,
	stripe_payment_intent_id TEXT
);

CREATE TABLE reservation_seats (
	id SERIAL PRIMARY KEY,
	reservation_id INTEGER NOT NULL REFERENCES reservations(id),
	seat_id INTEGER NOT NULL REFERENCES seats(id),
	ticket_type VARCHAR(10) NOT NULL DEFAULT 'normal'
	    CHECK (ticket_type IN ('normal', 'child', 'wheelchair')),
	UNIQUE (reservation_id, seat_id)
);

CREATE TABLE tickets (
	id SERIAL PRIMARY KEY,
	reservation_id INTEGER REFERENCES reservations(id),
	seat_id INTEGER NOT NULL REFERENCES seats(id),
	ticket_type VARCHAR(10) NOT NULL DEFAULT 'normal'
	    CHECK (ticket_type IN ('normal', 'child', 'wheelchair')),
	purchased_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	child_discount BOOLEAN DEFAULT FALSE,
	tenth_ticket_discount BOOLEAN DEFAULT FALSE,
	UNIQUE (reservation_id, seat_id)
);

CREATE TABLE processed_stripe_events (
	event_id TEXT PRIMARY KEY,
	processed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE company_booking_requests (
    id SERIAL PRIMARY KEY,
    company_name VARCHAR(150) NOT NULL,
    contact_name VARCHAR(100) NOT NULL,
    contact_email VARCHAR(255) NOT NULL,
    city VARCHAR(20) NOT NULL
        CHECK (city IN ('Oulu', 'Tampere')),
    preferred_date DATE NOT NULL,
    guest_count INTEGER NOT NULL
        CHECK (guest_count BETWEEN 1 AND 200),
    additional_requests TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

--placeholder movie for testing
INSERT INTO movies (
    title,
    duration_minutes,
    image_url,
    description,
    age_rating,
    featured,
    featured_position
) VALUES (
    'Placeholder Movie',
    120,
    'https://upload.wikimedia.org/wikipedia/fi/8/84/Oppenheimer-poster.jpg?utm_source=fi.wikipedia.org&utm_campaign=index&utm_content=original',
    'Movie details will appear here.',
    'PG-13',
    TRUE,
    1
);

--placeholder showtime for testing
INSERT INTO showtimes (
    movie_id,
    room_id,
    start_time,
    ticket_price,
    first_screening
) VALUES (
    1,
    2,
    '2025-01-01 19:00:00',
    16.90,
    FALSE
);