package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"pulse-backend/internal/client/auth"
	"pulse-backend/internal/client/schedule"
	"pulse-backend/internal/client/sdo"
	"pulse-backend/internal/config"
	"pulse-backend/internal/httpapi"
	"pulse-backend/internal/store/sqlite"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	cfg := config.Load()

	store, err := sqlite.Open(cfg.DBPath)
	if err != nil {
		logger.Error("failed_to_open_store", "err", err, "db_path", cfg.DBPath)
		os.Exit(1)
	}
	defer func() {
		if err := store.Close(); err != nil {
			logger.Warn("store_close_error", "err", err)
		}
	}()

	schedClient := schedule.NewClient(cfg)
	sdoCollector := sdo.NewCollector(cfg)
	authClient := auth.NewClient(cfg)

	api := httpapi.NewServer(cfg, store, schedClient, sdoCollector, authClient, logger)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           api.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      120 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("pulse_backend_starting", "port", cfg.Port, "store", store.Kind())
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("http_server_error", "err", err)
			stop()
		}
	}()

	<-ctx.Done()
	logger.Info("pulse_backend_shutting_down")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("http_shutdown_error", "err", err)
		os.Exit(1)
	}
	logger.Info("pulse_backend_stopped")
}
